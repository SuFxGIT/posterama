// app/api/tmdb/collection-images/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { and, eq, inArray } from "drizzle-orm"
import { db, getSettings } from "@/lib/db"
import { collectionMembers, plexCollections, posterMatches } from "@/lib/schema"
import { mapImage, sortByVoteDesc, type TmdbImage, type TmdbImagesResponse } from "@/lib/tmdb-images"
import { logger } from "@/lib/logger"

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const collectionId = searchParams.get("collectionId")
  if (!collectionId) {
    return NextResponse.json({ error: "collectionId is required" }, { status: 400 })
  }

  const settings = getSettings()
  const apiKey = settings?.tmdbApiKey ?? ""
  if (!apiKey) {
    return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 503 })
  }

  const allLogoLangs = searchParams.get("allLogoLangs") === "true"
  const langParam = allLogoLangs ? "" : "&include_image_language=en,null"

  // 1. Look up the collection row
  const collectionRow = db
    .select()
    .from(plexCollections)
    .where(eq(plexCollections.id, collectionId))
    .get()
  if (!collectionRow) {
    return NextResponse.json({ error: "Collection not found" }, { status: 404 })
  }
  const { folderId, tmdbId } = collectionRow

  // 2. Look up all members
  const memberRows = db
    .select()
    .from(collectionMembers)
    .where(eq(collectionMembers.collectionId, collectionId))
    .all()

  // 3. Resolve member tmdbIds via posterMatches (same folderId)
  type MemberMatch = { tmdbId: number; mediaType: string; memberTitle: string }
  const memberMatches: MemberMatch[] = []
  if (memberRows.length > 0) {
    const memberTitles = memberRows.map((r) => r.memberTitle)
    const matches = db
      .select()
      .from(posterMatches)
      .where(and(eq(posterMatches.folderId, folderId), inArray(posterMatches.title, memberTitles)))
      .all()
    const matchMap = new Map(matches.map((m) => [m.title, m]))
    for (const { memberTitle } of memberRows) {
      const match = matchMap.get(memberTitle)
      if (match) {
        memberMatches.push({ tmdbId: match.tmdbId, mediaType: match.mediaType, memberTitle })
      }
    }
  }

  // 4. Fire all fetches in parallel
  type FetchResult = { posters: TmdbImage[]; backdrops: TmdbImage[]; logos: TmdbImage[] }

  async function fetchCollection(): Promise<FetchResult | null> {
    if (tmdbId == null) return null
    try {
      const url = `https://api.themoviedb.org/3/collection/${tmdbId}/images?api_key=${apiKey}`
      const res = await fetch(url)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const data = (await res.json()) as {
        posters?: Record<string, unknown>[]
        backdrops?: Record<string, unknown>[]
      }
      return {
        posters: (data.posters ?? []).map((r) => mapImage(r, null)),
        backdrops: (data.backdrops ?? []).map((r) => mapImage(r, null)),
        logos: [],
      }
    } catch (err) {
      logger.warn({ msg: "collection_images_fetch_failed", collectionId, err: String(err) })
      return null
    }
  }

  async function fetchMember(m: MemberMatch): Promise<FetchResult | null> {
    try {
      const url = `https://api.themoviedb.org/3/${m.mediaType}/${m.tmdbId}/images?api_key=${apiKey}${langParam}`
      const res = await fetch(url)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const data = (await res.json()) as {
        posters?: Record<string, unknown>[]
        backdrops?: Record<string, unknown>[]
        logos?: Record<string, unknown>[]
      }
      return {
        posters: (data.posters ?? []).map((r) => mapImage(r, null)),
        backdrops: (data.backdrops ?? []).map((r) => mapImage(r, null)),
        logos: (data.logos ?? []).map((r) => mapImage(r, null)),
      }
    } catch (err) {
      logger.debug({ msg: "collection_member_images_fetch_failed", collectionId, memberTitle: m.memberTitle, err: String(err) })
      return null
    }
  }

  const [collectionResult, ...memberResults] = await Promise.all([
    fetchCollection(),
    ...memberMatches.map(fetchMember),
  ])

  // 5. Assemble — collection first, members second within each group
  const collPosters  = collectionResult?.posters   ?? []
  const collBackdrops = collectionResult?.backdrops ?? []
  const memberPosters  = memberResults.flatMap((r) => r?.posters   ?? [])
  const memberBackdrops = memberResults.flatMap((r) => r?.backdrops ?? [])
  const memberLogos    = memberResults.flatMap((r) => r?.logos     ?? [])

  const response: TmdbImagesResponse = {
    posters:   [...sortByVoteDesc(collPosters),   ...sortByVoteDesc(memberPosters)],
    backdrops: [...sortByVoteDesc(collBackdrops), ...sortByVoteDesc(memberBackdrops)],
    logos:     sortByVoteDesc(memberLogos),
  }

  return NextResponse.json(response)
}
