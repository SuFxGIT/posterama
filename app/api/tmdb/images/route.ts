// app/api/tmdb/images/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { logger } from "@/lib/logger"
import { fetchTmdbImages } from "@/lib/tmdb-images"

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const tmdbId = searchParams.get("tmdbId")
  const mediaType = searchParams.get("mediaType")

  if (!tmdbId || !mediaType) {
    return NextResponse.json({ error: "tmdbId and mediaType are required" }, { status: 400 })
  }
  if (mediaType !== "movie" && mediaType !== "tv") {
    return NextResponse.json({ error: "mediaType must be movie or tv" }, { status: 400 })
  }

  const settings = getSettings()
  const apiKey = settings?.tmdbApiKey ?? ""
  if (!apiKey) {
    return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 503 })
  }

  // Validate tmdbId is a positive integer — injected into URL path, must not contain separators
  const tmdbIdNum = parseInt(tmdbId, 10)
  if (isNaN(tmdbIdNum) || tmdbIdNum <= 0 || String(tmdbIdNum) !== tmdbId) {
    return NextResponse.json({ error: "tmdbId must be a positive integer" }, { status: 400 })
  }

  const allLogoLangs = searchParams.get("allLogoLangs") === "true"
  const t0 = Date.now()
  try {
    const images = await fetchTmdbImages(mediaType, tmdbIdNum, apiKey, allLogoLangs)
    logger.debug({ msg: "tmdb_images_ok", tmdbId: tmdbIdNum, mediaType, allLogoLangs, ms: Date.now() - t0 })
    return NextResponse.json(images)
  } catch (err) {
    const status = (err as { status?: number }).status ?? 502
    logger.warn({ msg: "tmdb_images_upstream_error", tmdbId: tmdbIdNum, mediaType, status, ms: Date.now() - t0 })
    return NextResponse.json({ error: "TMDB upstream error" }, { status })
  }
}
