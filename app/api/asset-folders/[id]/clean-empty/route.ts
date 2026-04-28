export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { readdirSync, existsSync, rmSync } from "fs"
import { join } from "path"
import { getAssetFolderById } from "@/lib/db"
import { POSTER_FILENAMES, SEASON_FILE_RE } from "@/lib/posters"
import { logger } from "@/lib/logger"
import { refreshFolderStats } from "@/lib/folder-stats"

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    const folder = getAssetFolderById(id)

    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const entries = readdirSync(folder.path, { withFileTypes: true })
    const emptyDirs = entries
      .filter((e) => e.isDirectory())
      .filter((e) => {
        const dirPath = join(folder.path, e.name)
        if (POSTER_FILENAMES.some((name) => existsSync(join(dirPath, name)))) return false
        try {
          const files = readdirSync(dirPath)
          if (files.some((f) => SEASON_FILE_RE.test(f))) return false
        } catch {
          return false
        }
        return true
      })

    for (const e of emptyDirs) {
      rmSync(join(folder.path, e.name), { recursive: true, force: true })
    }

    logger.info({ msg: "clean_empty_completed", folderId: id, deleted: emptyDirs.length })
    refreshFolderStats(id)
    return NextResponse.json({ deleted: emptyDirs.length })
  } catch (err) {
    logger.error({ msg: "clean_empty_failed", folderId: id, err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to clean empty folders" }, { status: 500 })
  }
}
