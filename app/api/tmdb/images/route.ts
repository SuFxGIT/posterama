// app/api/tmdb/images/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { logger } from "@/lib/logger"

type TmdbImage = {
  filePath: string
  isoLang: string | null
  aspectRatio: number
  width: number
  height: number
  voteAverage: number
  fileType?: string
}

function mapImage(r: Record<string, unknown>): TmdbImage {
  return {
    filePath: r.file_path as string,
    isoLang: (r.iso_639_1 as string | null) ?? null,
    aspectRatio: r.aspect_ratio as number,
    width: r.width as number,
    height: r.height as number,
    voteAverage: r.vote_average as number,
    fileType: r.file_type as string | undefined,
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const tmdbId = searchParams.get("tmdbId")
  const mediaType = searchParams.get("mediaType")

  if (!tmdbId || !mediaType) {
    return NextResponse.json({ error: "tmdbId and mediaType are required" }, { status: 400 })
  }
  if (mediaType !== "movie" && mediaType !== "tv" && mediaType !== "collection") {
    return NextResponse.json({ error: "mediaType must be movie, tv, or collection" }, { status: 400 })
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
  // Collections don't support the include_image_language filter and have no logos
  const langParam = mediaType === "collection" ? "" : allLogoLangs ? "" : "&include_image_language=en,null"
  const urlPath = mediaType === "collection" ? `collection/${tmdbIdNum}` : `${mediaType}/${tmdbIdNum}`
  const url = `https://api.themoviedb.org/3/${urlPath}/images?api_key=${apiKey}${langParam}`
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
    posters: (data.posters ?? []).map(mapImage),
    backdrops: (data.backdrops ?? []).map(mapImage),
    logos: (data.logos ?? []).map(mapImage),
  })
}
