export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { searchMovies, searchTv, TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"
import { logger } from "@/lib/logger"

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const q = searchParams.get("q")
    const type = searchParams.get("type")
    const yearRaw = searchParams.get("year")

    if (!q || !type) {
      return NextResponse.json({ error: "q and type are required" }, { status: 400 })
    }
    if (type !== "movie" && type !== "tv") {
      return NextResponse.json({ error: "type must be movie or tv" }, { status: 400 })
    }

    const year = yearRaw ? Number(yearRaw) : undefined
    const settings = getSettings()
    const apiKey = settings?.tmdbApiKey ?? ""

    const results =
      type === "movie"
        ? await searchMovies(q, year, apiKey)
        : await searchTv(q, year, apiKey)

    logger.debug({ msg: "tmdb_search_ok", type, q, year: year ?? null, count: results.length })
    return NextResponse.json(results)
  } catch (err) {
    if (err instanceof TmdbConfigError) {
      return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
    }
    if (err instanceof TmdbUpstreamError) {
      logger.warn({ msg: "tmdb_search_upstream_error", status: err.status })
      return NextResponse.json({ error: "TMDB request failed" }, { status: 502 })
    }
    logger.error({ msg: "tmdb_search_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
