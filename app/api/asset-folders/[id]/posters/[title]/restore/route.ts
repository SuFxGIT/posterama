// app/api/asset-folders/[id]/posters/[title]/restore/route.ts
// Puts back the posters Posterama replaced (kept in ORIGINALS_DIR).
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getAssetFolderById } from "@/lib/db"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { restoreOriginals } from "@/lib/poster-files"
import { logger } from "@/lib/logger"
import { recordActivity } from "@/lib/activity"

export async function POST(_request: Request, { params }: { params: Promise<{ id: string; title: string }> }) {
  const { id, title } = await params
  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  const sanitized = sanitizeTitlePath(title, folder.path)
  if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
  const { decodedTitle, titleDir } = sanitized

  try {
    const restored = restoreOriginals({ folderId: id, dirTitle: decodedTitle, titleDir })
    if (restored > 0) {
      recordActivity({
        kind: "posters",
        summary: `Restored the original poster${restored === 1 ? "" : "s"} of ${decodedTitle}`,
        items: [{ title: `${folder.label}/${decodedTitle}`, result: "restored" }],
        trigger: "right-click",
      })
    }
    return NextResponse.json({ restored })
  } catch (err) {
    logger.error({ msg: "poster_restore_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err) })
    return new NextResponse(null, { status: 500 })
  }
}
