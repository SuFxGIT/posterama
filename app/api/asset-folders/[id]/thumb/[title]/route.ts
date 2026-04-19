export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync, mkdirSync, readFileSync, statSync } from "fs"
import { join } from "path"
import { getAssetFolderById } from "@/lib/db"
import { THUMB_W, THUMB_H, THUMB_QUALITY, POSTER_FILENAMES } from "@/lib/posters"
import { THUMBS_DIR } from "@/lib/constants"
import { thumbCachePath } from "@/lib/thumbnails"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { logger } from "@/lib/logger"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; title: string }> }
) {
  const { id, title } = await params

  // 1. DB lookup — folder.path comes from DB, never from the request
  const folder = getAssetFolderById(id)
  if (!folder) {
    return new NextResponse(null, { status: 404 })
  }

  // 2. Decode, sanitise, and resolve title path
  const sanitized = sanitizeTitlePath(title, folder.path)
  if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
  const { decodedTitle, titleDir } = sanitized

  const posterFilename = POSTER_FILENAMES.find((name) => existsSync(join(titleDir, name)))
  if (!posterFilename) {
    return new NextResponse(null, { status: 404 })
  }
  const sourcePath = join(titleDir, posterFilename)

  // 4. Compute deterministic cache path
  const cachePath = thumbCachePath(id, decodedTitle)

  // 5. Generate thumbnail if not cached or source is newer than cached thumb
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
      logger.debug({ msg: "thumb_generated", folderId: id, title: decodedTitle, ms: Date.now() - thumbT0, sourceSizeKb: Math.round(sourceStat.size / 1024) })
    } catch (err) {
      logger.error({ msg: "thumb_generate_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err) })
      return new NextResponse(null, { status: 500 })
    }
  }

  // 6. Stream cached WebP with long-lived immutable cache headers
  const imageData = readFileSync(cachePath)
  return new NextResponse(imageData, {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  })
}
