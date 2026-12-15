// app/api/asset-folders/[id]/bulk-apply/route.ts
// Renders a template onto one title with automatically picked images. The client
// calls it once per title: save=false returns a preview, save=true writes the poster.
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync, unlinkSync } from "fs"
import { join } from "path"
import { z } from "zod"
import { nanoid } from "nanoid"
import { getAssetFolderById } from "@/lib/db"
import { THUMBS_DIR, PREVIEW_FILE_PREFIX } from "@/lib/constants"
import { TEMPLATE_ID_REGEX } from "@/lib/template-loader"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { BulkSkip, renderForTitle } from "@/lib/bulk-render"
import { savePoster } from "@/lib/poster-files"
import { logger } from "@/lib/logger"

const bodySchema = z.object({
  title: z.string().min(1),
  templateId: z.string().regex(TEMPLATE_ID_REGEX),
  startFrom: z.enum(["tmdb", "original"]),
  withLogo: z.boolean(),
  save: z.boolean(),
})

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  const parsed = bodySchema.safeParse(await request.json())
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  const { title, templateId, startFrom, withLogo, save } = parsed.data

  const sanitized = sanitizeTitlePath(encodeURIComponent(title), folder.path)
  if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
  const { decodedTitle, titleDir } = sanitized
  if (!existsSync(titleDir)) return NextResponse.json({ error: "Title folder not found" }, { status: 404 })

  const previewKey = PREVIEW_FILE_PREFIX + nanoid(10)
  const outPath = join(THUMBS_DIR, previewKey + ".png")
  try {
    const result = await renderForTitle({ folder, dirTitle: decodedTitle, titleDir, templateId, startFrom, withLogo, outPath })
    if (!save) return NextResponse.json({ ...result, previewKey })
    savePoster({ folderId: id, dirTitle: decodedTitle, titleDir, srcPath: outPath })
    return NextResponse.json({ ...result, saved: true })
  } catch (err) {
    if (err instanceof BulkSkip) return NextResponse.json({ skipped: err.message })
    logger.error({ msg: "bulk_apply_failed", folderId: id, title: decodedTitle, templateId, err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Render failed" }, { status: 500 })
  } finally {
    if (save && existsSync(outPath)) {
      try { unlinkSync(outPath) } catch { /* temp file; cleared with the thumbnail cache anyway */ }
    }
  }
}
