export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { findByImdbId, TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"
import { logger } from "@/lib/logger"

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const imdbId = searchParams.get("imdb_id")
  const type = searchParams.get("type") as "movie" | "tv" | null

  try {
    if (!imdbId || !type) {
      return NextResponse.json({ error: "imdb_id and type are required" }, { status: 400 })
    }
    if (type !== "movie" && type !== "tv") {
      return NextResponse.json({ error: "type must be movie or tv" }, { status: 400 })
    }

    const settings = getSettings()
    const apiKey = settings?.tmdbApiKey ?? ""

    const result = await findByImdbId(imdbId, type, apiKey)
    logger.debug({ msg: "tmdb_find_ok", imdbId, type, tmdbId: result.tmdbId ?? null })
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof TmdbConfigError) {
      return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
    }
    if (err instanceof TmdbUpstreamError) {
      if (err.notFound) {
        logger.debug({ msg: "tmdb_find_not_found", imdbId, type })
        return NextResponse.json({ error: "IMDB ID not found on TMDB" }, { status: 400 })
      }
      logger.warn({ msg: "tmdb_find_upstream_error", imdbId, type, status: err.status })
      return NextResponse.json({ error: "TMDB request failed" }, { status: 502 })
    }
    logger.error({ msg: "tmdb_find_failed", imdbId, type, err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
