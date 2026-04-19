export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "fs"
import { join } from "path"
import { getAssetFolderById } from "@/lib/db"
import { THUMB_W, THUMB_H, THUMB_QUALITY } from "@/lib/posters"
import { THUMBS_DIR } from "@/lib/constants"
import { seasonThumbCachePath, seasonFileRe } from "@/lib/thumbnails"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { logger } from "@/lib/logger"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; title: string; n: string }> }
) {
  const { id, title, n } = await params

  const seasonNumber = parseInt(n, 10)
  if (isNaN(seasonNumber) || seasonNumber < 0) {
    return new NextResponse(null, { status: 400 })
  }

  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  const sanitized = sanitizeTitlePath(title, folder.path)
  if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
  const { decodedTitle, titleDir } = sanitized

  // Find the first matching Season{n}.* file (case-insensitive)
  const seasonRe = seasonFileRe(seasonNumber)
  let seasonFilename: string | undefined
  try {
    seasonFilename = readdirSync(titleDir).find((f) => seasonRe.test(f))
  } catch {
    return new NextResponse(null, { status: 404 })
  }
  if (!seasonFilename) return new NextResponse(null, { status: 404 })

  const sourcePath = join(titleDir, seasonFilename)
  const cachePath = seasonThumbCachePath(id, decodedTitle, seasonNumber)

  const sourceStat = statSync(sourcePath)
  const cacheExists = existsSync(cachePath)
  const sourceNewer = cacheExists
    ? sourceStat.mtimeMs > statSync(cachePath).mtimeMs
    : false

  if (!cacheExists || sourceNewer) {
    try {
      mkdirSync(THUMBS_DIR, { recursive: true })
      const sharp = (await import("sharp")).default
      const thumbT0 = Date.now()
      await sharp(sourcePath)
        .resize(THUMB_W, THUMB_H, { fit: "cover", position: "top" })
        .webp({ quality: THUMB_QUALITY })
        .toFile(cachePath)
      logger.debug({ msg: "season_thumb_generated", folderId: id, title: decodedTitle, seasonNumber, ms: Date.now() - thumbT0, sourceSizeKb: Math.round(sourceStat.size / 1024) })
    } catch (err) {
      logger.error({ msg: "season_thumb_generate_failed", folderId: id, title: decodedTitle, seasonNumber, err: err instanceof Error ? err.message : String(err) })
      return new NextResponse(null, { status: 500 })
    }
  }

  const imageData = readFileSync(cachePath)
  return new NextResponse(imageData, {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  })
}
