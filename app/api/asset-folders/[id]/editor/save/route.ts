// app/api/asset-folders/[id]/editor/save/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { copyFileSync, existsSync, unlinkSync } from "fs"
import { join, sep } from "path"
import { z } from "zod"
import { db, getAssetFolderById } from "@/lib/db"
import { THUMBS_DIR, PREVIEW_FILE_PREFIX } from "@/lib/constants"
import { POSTER_FILENAMES } from "@/lib/posters"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { thumbCachePath, seasonThumbCachePath } from "@/lib/thumbnails"
import { logger } from "@/lib/logger"
import { seasonPosterStates } from "@/lib/schema"

const bodySchema = z.object({
  previewKey: z.string()
    .startsWith(PREVIEW_FILE_PREFIX)
    .refine((k) => !k.includes("/") && !k.includes("\\"), "No separators allowed"),
  title: z.string().min(1),
  seasonNumber: z.number().int().min(0).optional(),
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
  const { previewKey, title, seasonNumber } = parsed.data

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

  const posterFilename = seasonNumber !== undefined
    ? `Season${seasonNumber}.png`
    : POSTER_FILENAMES.find((name) => existsSync(join(titleDir, name))) ?? "poster.png"
  const posterDest = join(titleDir, posterFilename)

  try {
    copyFileSync(previewPath, posterDest)
    logger.info({ msg: "poster_saved", folderId: id, title: decodedTitle, dest: posterDest, ...(seasonNumber !== undefined ? { seasonNumber } : {}) })
  } catch (err) {
    logger.error({ msg: "poster_save_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err), ...(seasonNumber !== undefined ? { seasonNumber } : {}) })
    return new NextResponse(null, { status: 500 })
  }

  try {
    unlinkSync(previewPath)
  } catch (err) {
    logger.warn({ msg: "preview_cleanup_failed", previewPath, err: String(err) })
  }

  const cachePath = seasonNumber !== undefined
    ? seasonThumbCachePath(id, decodedTitle, seasonNumber)
    : thumbCachePath(id, decodedTitle)
  try {
    if (existsSync(cachePath)) unlinkSync(cachePath)
  } catch (err) {
    logger.warn({ msg: "thumb_cache_bust_failed", cachePath, err: String(err) })
  }

  // If a season poster was saved, update seasonPosterStates directly (no TMDB re-fetch needed)
  if (seasonNumber !== undefined) {
    try {
      db.insert(seasonPosterStates)
        .values({ folderId: id, dirTitle: decodedTitle, seasonNumber, hasPoster: true })
        .onConflictDoUpdate({
          target: [seasonPosterStates.folderId, seasonPosterStates.dirTitle, seasonPosterStates.seasonNumber],
          set: { hasPoster: true },
        })
        .run()
    } catch (err) {
      logger.warn({ msg: "season_poster_state_update_failed", folderId: id, title: decodedTitle, seasonNumber, err: String(err) })
    }
  }

  return NextResponse.json({ ok: true })
}
