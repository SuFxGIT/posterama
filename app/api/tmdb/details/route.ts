export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { getMovieDetails, getTvDetails, TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const idRaw = searchParams.get("id")
  const type = searchParams.get("type")

  if (!idRaw || !type) {
    return NextResponse.json({ error: "Missing required params: id, type" }, { status: 400 })
  }
  if (type !== "movie" && type !== "tv") {
    return NextResponse.json({ error: "type must be movie or tv" }, { status: 400 })
  }

  const tmdbId = parseInt(idRaw, 10)
  if (!Number.isFinite(tmdbId) || tmdbId <= 0) {
    return NextResponse.json({ error: "id must be a positive integer" }, { status: 400 })
  }

  try {
    const settings = getSettings()
    const apiKey = settings?.tmdbApiKey ?? ""
    const details =
      type === "movie"
        ? await getMovieDetails(tmdbId, apiKey)
        : await getTvDetails(tmdbId, apiKey)

    return NextResponse.json({
      tmdbId: details.tmdbId,
      mediaType: details.mediaType,
      title: details.title,
      year: details.year,
      overview: details.overview,
      posterPath: details.posterPath,
      certification: details.certification,
      voteAverage: details.voteAverage,
    })
  } catch (err) {
    if (err instanceof TmdbConfigError) {
      return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
    }
    if (err instanceof TmdbUpstreamError) {
      if (err.notFound) return NextResponse.json({ error: "TMDB ID not found" }, { status: 400 })
      return NextResponse.json({ error: "TMDB API error" }, { status: 502 })
    }
    throw err
  }
}
