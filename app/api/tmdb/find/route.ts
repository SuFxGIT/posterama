export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { findByImdbId, TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const imdbId = searchParams.get("imdb_id")
    const type = searchParams.get("type")

    if (!imdbId || !type) {
      return NextResponse.json({ error: "imdb_id and type are required" }, { status: 400 })
    }
    if (type !== "movie" && type !== "tv") {
      return NextResponse.json({ error: "type must be movie or tv" }, { status: 400 })
    }

    const settings = getSettings()
    const apiKey = settings?.tmdbApiKey ?? ""

    const result = await findByImdbId(imdbId, type, apiKey)
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof TmdbConfigError) {
      return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
    }
    if (err instanceof TmdbUpstreamError) {
      if (err.notFound) {
        return NextResponse.json({ error: "IMDB ID not found on TMDB" }, { status: 400 })
      }
      return NextResponse.json({ error: "TMDB request failed" }, { status: 502 })
    }
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
