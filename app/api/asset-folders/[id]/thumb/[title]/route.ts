export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync, mkdirSync, readFileSync, statSync } from "fs"
import { join, sep } from "path"
import { createHash } from "crypto"
import { getAssetFolderById } from "@/lib/db"
import { THUMB_W, THUMB_H, THUMB_QUALITY, POSTER_FILENAMES } from "@/lib/posters"

const THUMBS_DIR = process.env.THUMBS_PATH ?? "/config/thumbs"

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

  // 2. Decode and sanitise title
  let decodedTitle: string
  try {
    decodedTitle = decodeURIComponent(title)
  } catch {
    return new NextResponse(null, { status: 400 })
  }

  if (decodedTitle.includes("..") || decodedTitle.includes("/") || decodedTitle.includes("\\")) {
    return new NextResponse(null, { status: 400 })
  }

  // 3. Build and verify source path stays within folder.path
  const titleDir = join(folder.path, decodedTitle)
  if (!titleDir.startsWith(folder.path + sep)) {
    return new NextResponse(null, { status: 403 })
  }

  const posterFilename = POSTER_FILENAMES.find((name) => existsSync(join(titleDir, name)))
  if (!posterFilename) {
    return new NextResponse(null, { status: 404 })
  }
  const sourcePath = join(titleDir, posterFilename)

  // 4. Compute deterministic cache filename
  const hash = createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)
  const cacheFilename = `${id}_${hash}.webp`
  const cachePath = join(THUMBS_DIR, cacheFilename)

  // 5. Generate thumbnail if not cached or source is newer than cached thumb
  const cacheExists = existsSync(cachePath)
  const sourceNewer = cacheExists
    ? statSync(sourcePath).mtimeMs > statSync(cachePath).mtimeMs
    : false
  if (!cacheExists || sourceNewer) {
    try {
      mkdirSync(THUMBS_DIR, { recursive: true })
      const sharp = (await import("sharp")).default
      await sharp(sourcePath)
        .resize(THUMB_W, THUMB_H, { fit: "cover", position: "top" })
        .webp({ quality: THUMB_QUALITY })
        .toFile(cachePath)
    } catch {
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
