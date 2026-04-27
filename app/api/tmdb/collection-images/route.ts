// app/api/tmdb/collection-images/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { db, getSettings } from "@/lib/db"
import { collectionMembers, plexCollections } from "@/lib/schema"
import { mapImage, sortByVoteDesc, type TmdbImagesResponse } from "@/lib/tmdb-images"
import { getCollectionDetails } from "@/lib/tmdb"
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
  const tmdbId = collectionRow.tmdbId

  // 2. Determine which member items to fetch images for
  type MemberItem = { tmdbId: number; mediaType: string }
  let itemsToFetch: MemberItem[] = []

  // NOTE: MemberItem is declared here (before the if/else) so it is in scope
  // for the fetchMember function defined later in the same function body.

  if (tmdbId != null) {
    // TMDB matched — use full TMDB parts list (always movies)
    // Covers both Plex+TMDB and TMDB-only scenarios
    try {
      const details = await getCollectionDetails(tmdbId, apiKey)
      itemsToFetch = details.parts.map((p) => ({ tmdbId: p.id, mediaType: "movie" }))
    } catch (err) {
      logger.warn({ msg: "collection_images_parts_fetch_failed", collectionId, err: err instanceof Error ? err.message : String(err) })
      // itemsToFetch remains [] — collection-level images still fetched below
    }
  } else {
    // Plex-only — fall back to stored memberTmdbId / memberMediaType
    const memberRows = db
      .select()
      .from(collectionMembers)
      .where(eq(collectionMembers.collectionId, collectionId))
      .all()
    itemsToFetch = memberRows
      .filter((r): r is typeof r & { memberTmdbId: number; memberMediaType: "movie" | "tv" } =>
        r.memberTmdbId !== null && (r.memberMediaType === "movie" || r.memberMediaType === "tv")
      )
      .map((r) => ({ tmdbId: r.memberTmdbId, mediaType: r.memberMediaType }))
  }

  // 4. Fire all fetches in parallel
  async function fetchCollection(): Promise<TmdbImagesResponse | null> {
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
      logger.warn({ msg: "collection_images_fetch_failed", collectionId, err: err instanceof Error ? err.message : String(err) })
      return null
    }
  }

  async function fetchMember({ tmdbId, mediaType }: MemberItem): Promise<TmdbImagesResponse | null> {
    try {
      const url = `https://api.themoviedb.org/3/${mediaType}/${tmdbId}/images?api_key=${apiKey}${langParam}`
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
      logger.warn({ msg: "collection_images_member_fetch_failed", tmdbId, mediaType, err: err instanceof Error ? err.message : String(err) })
      return null
    }
  }

  const [collectionResult, ...memberResults] = await Promise.all([
    fetchCollection(),
    ...itemsToFetch.map(fetchMember),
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
