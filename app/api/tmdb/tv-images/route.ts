// app/api/tmdb/tv-images/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { and, eq } from "drizzle-orm"
import { db, getSettings } from "@/lib/db"
import { mediaItems } from "@/lib/schema"
import { mapImage, sortByVoteDesc, type TmdbImage, type TmdbImagesResponse } from "@/lib/tmdb-images"
import { logger } from "@/lib/logger"

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const tmdbIdRaw = searchParams.get("tmdbId")

  if (!tmdbIdRaw) {
    return NextResponse.json({ error: "tmdbId is required" }, { status: 400 })
  }
  const tmdbId = parseInt(tmdbIdRaw, 10)
  if (isNaN(tmdbId) || tmdbId <= 0 || String(tmdbId) !== tmdbIdRaw) {
    return NextResponse.json({ error: "tmdbId must be a positive integer" }, { status: 400 })
  }

  const settings = getSettings()
  const apiKey = settings?.tmdbApiKey ?? ""
  if (!apiKey) {
    return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 503 })
  }

  const allLogoLangs = searchParams.get("allLogoLangs") === "true"
  const langParam = allLogoLangs ? "" : "&include_image_language=en,null"

  // 1. Look up season list from mediaItems
  const mediaRow = db
    .select()
    .from(mediaItems)
    .where(and(eq(mediaItems.tmdbId, tmdbId), eq(mediaItems.mediaType, "tv")))
    .get()

  let seasonNumbers: number[] = []
  if (mediaRow?.seasons) {
    try {
      const parsed = JSON.parse(mediaRow.seasons) as { season_number: number }[]
      seasonNumbers = parsed.map((s) => s.season_number)
    } catch {
      // malformed JSON — treat as no seasons, not an error
    }
  }

  // 2. Fire all fetches in parallel
  type FetchResult = { posters: TmdbImage[]; backdrops: TmdbImage[]; logos: TmdbImage[] }

  async function fetchShow(): Promise<FetchResult | null> {
    try {
      const url = `https://api.themoviedb.org/3/tv/${tmdbId}/images?api_key=${apiKey}${langParam}`
      const res = await fetch(url)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const data = (await res.json()) as {
        posters?: Record<string, unknown>[]
        backdrops?: Record<string, unknown>[]
        logos?: Record<string, unknown>[]
      }
      return {
        posters:   (data.posters   ?? []).map((r) => mapImage(r, null)),
        backdrops: (data.backdrops ?? []).map((r) => mapImage(r, null)),
        logos:     (data.logos     ?? []).map((r) => mapImage(r, null)),
      }
    } catch (err) {
      logger.warn({ msg: "tv_show_images_fetch_failed", tmdbId, err: String(err) })
      return null
    }
  }

  async function fetchSeason(seasonNumber: number): Promise<TmdbImage[]> {
    try {
      const url = `https://api.themoviedb.org/3/tv/${tmdbId}/season/${seasonNumber}/images?api_key=${apiKey}`
      const res = await fetch(url)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const data = (await res.json()) as { posters?: Record<string, unknown>[] }
      return (data.posters ?? []).map((r) => mapImage(r, seasonNumber))
    } catch (err) {
      logger.debug({ msg: "tv_season_images_fetch_failed", tmdbId, seasonNumber, err: String(err) })
      return []
    }
  }

  const [showResult, ...seasonResults] = await Promise.all([
    fetchShow(),
    ...seasonNumbers.map(fetchSeason),
  ])

  const showPosters   = showResult?.posters   ?? []
  const showBackdrops = showResult?.backdrops ?? []
  const showLogos     = showResult?.logos     ?? []
  // All season posters flat, in season order (each tagged with its seasonNumber)
  const allSeasonPosters = seasonResults.flat()

  const response: TmdbImagesResponse = {
    posters:   [...sortByVoteDesc(showPosters), ...sortByVoteDesc(allSeasonPosters)],
    backdrops: sortByVoteDesc(showBackdrops),
    logos:     sortByVoteDesc(showLogos),
  }

  return NextResponse.json(response)
}
