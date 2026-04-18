// app/api/asset-folders/[id]/editor/save/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { copyFileSync, existsSync, unlinkSync } from "fs"
import { join, sep } from "path"
import { z } from "zod"
import { getAssetFolderById } from "@/lib/db"
import { THUMBS_DIR, PREVIEW_FILE_PREFIX } from "@/lib/constants"
import { POSTER_FILENAMES } from "@/lib/posters"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { thumbCachePath } from "@/lib/thumbnails"
import { logger } from "@/lib/logger"

const bodySchema = z.object({
  previewKey: z.string()
    .startsWith(PREVIEW_FILE_PREFIX)
    .refine((k) => !k.includes("/") && !k.includes("\\"), "No separators allowed"),
  title: z.string().min(1),
})

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params

  const parsed = bodySchema.safeParse(await request.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  }
  const { previewKey, title } = parsed.data

  const previewPath = join(THUMBS_DIR, previewKey + ".png")
  if (!previewPath.startsWith(THUMBS_DIR + sep)) {
    return new NextResponse(null, { status: 403 })
  }
  if (!existsSync(previewPath)) {
    return new NextResponse(null, { status: 404 })
  }

  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  // Pass the raw title directly — sanitizeTitlePath decodes internally (same pattern as DELETE /posters/[title])
  const sanitized = sanitizeTitlePath(title, folder.path)
  if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
  const { decodedTitle, titleDir } = sanitized

  const posterFilename =
    POSTER_FILENAMES.find((name) => existsSync(join(titleDir, name))) ?? "poster.png"
  const posterDest = join(titleDir, posterFilename)

  try {
    copyFileSync(previewPath, posterDest)
    logger.info({ msg: "poster_saved", folderId: id, title: decodedTitle, dest: posterDest })
  } catch (err) {
    logger.error({ msg: "poster_save_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err) })
    return new NextResponse(null, { status: 500 })
  }

  try {
    unlinkSync(previewPath)
  } catch (err) {
    logger.warn({ msg: "preview_cleanup_failed", previewPath, err: String(err) })
  }

  const cachePath = thumbCachePath(id, decodedTitle)
  try {
    if (existsSync(cachePath)) unlinkSync(cachePath)
  } catch (err) {
    logger.warn({ msg: "thumb_cache_bust_failed", cachePath, err: String(err) })
  }

  return NextResponse.json({ ok: true })
}
