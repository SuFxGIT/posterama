// app/api/tmdb/images/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { logger } from "@/lib/logger"
import { mapImage, sortByVoteDesc } from "@/lib/tmdb-images"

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
  const langParam = allLogoLangs ? "" : "&include_image_language=en,null"
  const url = `https://api.themoviedb.org/3/${mediaType}/${tmdbIdNum}/images?api_key=${apiKey}${langParam}`
  const t0 = Date.now()
  const res = await fetch(url)
  if (!res.ok) {
    logger.warn({ msg: "tmdb_images_upstream_error", tmdbId: tmdbIdNum, mediaType, status: res.status, ms: Date.now() - t0 })
    return NextResponse.json({ error: "TMDB upstream error" }, { status: res.status })
  }
  logger.debug({ msg: "tmdb_images_ok", tmdbId: tmdbIdNum, mediaType, allLogoLangs, ms: Date.now() - t0 })

  const data = (await res.json()) as {
    posters?: Record<string, unknown>[]
    backdrops?: Record<string, unknown>[]
    logos?: Record<string, unknown>[]
  }

  return NextResponse.json({
    posters: sortByVoteDesc((data.posters ?? []).map((r) => mapImage(r))),
    backdrops: sortByVoteDesc((data.backdrops ?? []).map((r) => mapImage(r))),
    logos: sortByVoteDesc((data.logos ?? []).map((r) => mapImage(r))),
  })
}
