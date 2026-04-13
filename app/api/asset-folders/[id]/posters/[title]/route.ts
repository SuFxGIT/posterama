export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync, rmSync } from "fs"
import { join } from "path"
import { createHash } from "crypto"
import { eq, and } from "drizzle-orm"
import { db, getAssetFolderById } from "@/lib/db"
import { posterMatches } from "@/lib/schema"
import { THUMBS_DIR } from "@/lib/constants"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { logger } from "@/lib/logger"
import { refreshFolderStats } from "@/lib/folder-stats"

export async function DELETE(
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

  // 4. Delete title directory and thumb cache
  try {
    rmSync(titleDir, { recursive: true, force: true })

    db.delete(posterMatches)
      .where(and(eq(posterMatches.folderId, id), eq(posterMatches.title, decodedTitle)))
      .run()

    const hash = createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)
    const cachePath = join(THUMBS_DIR, `${id}_${hash}.webp`)
    if (existsSync(cachePath)) {
      rmSync(cachePath)
    }
    logger.info({ msg: "poster_deleted", folderId: id, title: decodedTitle })
    refreshFolderStats(id)
  } catch (err) {
    logger.error({ msg: "poster_delete_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err) })
    return new NextResponse(null, { status: 500 })
  }

  return new NextResponse(null, { status: 204 })
}
