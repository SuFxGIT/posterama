// app/api/asset-folders/[id]/bulk-apply/route.ts
// Previews a template on one title with automatically picked images, as bulk apply
// would render it. Saving runs as a background job (bulk-jobs).
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync } from "fs"
import { join } from "path"
import { z } from "zod"
import { nanoid } from "nanoid"
import { getAssetFolderById } from "@/lib/db"
import { THUMBS_DIR, PREVIEW_FILE_PREFIX } from "@/lib/constants"
import { TEMPLATE_ID_REGEX } from "@/lib/template-loader"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { BulkSkip, renderForTitle, seasonTargetsFor } from "@/lib/bulk-render"
import { logger } from "@/lib/logger"

const bodySchema = z.object({
  title: z.string().min(1),
  /** "" = no template: the base poster only, as it is. */
  templateId: z.union([z.literal(""), z.string().regex(TEMPLATE_ID_REGEX)]),
  // "original" is the old name of "current" (older open tabs may still send it)
  startFrom: z.enum(["tmdb", "current", "original"]).transform((v) => (v === "original" ? "current" : v)),
  withLogo: z.boolean(),
  /** Previews the show's nth season that bulk apply would render (0 = the first). */
  seasonIndex: z.number().int().min(0).max(100).optional(),
})

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  const parsed = bodySchema.safeParse(await request.json())
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  const { title, templateId, startFrom, withLogo, seasonIndex } = parsed.data

  const sanitized = sanitizeTitlePath(encodeURIComponent(title), folder.path)
  if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
  const { decodedTitle, titleDir } = sanitized
  if (!existsSync(titleDir)) return NextResponse.json({ error: "Title folder not found" }, { status: 404 })

  let seasonNumber: number | undefined
  if (seasonIndex !== undefined) {
    seasonNumber = seasonTargetsFor(id, decodedTitle, titleDir)[seasonIndex]
    if (seasonNumber === undefined) {
      return NextResponse.json({ skipped: seasonIndex === 0 ? "No seasons found for this show" : "No more seasons" })
    }
  }

  const previewKey = PREVIEW_FILE_PREFIX + nanoid(10)
  const outPath = join(THUMBS_DIR, previewKey + ".png")
  try {
    const result = await renderForTitle({ folder, dirTitle: decodedTitle, titleDir, templateId, startFrom, withLogo, outPath, ...(seasonNumber !== undefined ? { seasonNumber } : {}) })
    return NextResponse.json({ ...result, previewKey, ...(seasonNumber !== undefined ? { seasonNumber } : {}) })
  } catch (err) {
    if (err instanceof BulkSkip) return NextResponse.json({ skipped: err.message, ...(seasonNumber !== undefined ? { seasonNumber } : {}) })
    logger.error({ msg: "bulk_preview_failed", folderId: id, title: decodedTitle, templateId, err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Render failed" }, { status: 500 })
  }
}
