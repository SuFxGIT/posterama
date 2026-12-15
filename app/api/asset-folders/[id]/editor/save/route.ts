// app/api/asset-folders/[id]/editor/save/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync, unlinkSync } from "fs"
import { join, sep } from "path"
import { z } from "zod"
import { db, getAssetFolderById } from "@/lib/db"
import { THUMBS_DIR, PREVIEW_FILE_PREFIX } from "@/lib/constants"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { savePoster } from "@/lib/poster-files"
import { logger } from "@/lib/logger"
import { recordActivity } from "@/lib/activity"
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

  // Client sends URI-encoded title; sanitizeTitlePath decodes it internally
  const sanitized = sanitizeTitlePath(title, folder.path)
  if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
  const { decodedTitle, titleDir } = sanitized

  try {
    savePoster({ folderId: id, dirTitle: decodedTitle, titleDir, srcPath: previewPath, seasonNumber })
  } catch (err) {
    logger.error({ msg: "poster_save_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err), ...(seasonNumber !== undefined ? { seasonNumber } : {}) })
    return new NextResponse(null, { status: 500 })
  }

  recordActivity({
    kind: "posters",
    summary: `Saved ${seasonNumber !== undefined ? `the Season ${seasonNumber} poster` : "a poster"} for ${decodedTitle} from the editor`,
    items: [{ title: `${folder.label}/${decodedTitle}`, result: "saved" }],
    trigger: "editor",
  })

  try {
    unlinkSync(previewPath)
  } catch (err) {
    logger.warn({ msg: "preview_cleanup_failed", previewPath, err: String(err) })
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
