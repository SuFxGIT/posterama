// lib/startup.ts — server-only. Call once at process start, after migrations.
import { readdirSync, rmSync, statSync } from "fs"
import { join } from "path"
import { db } from "@/lib/db"
import { assetFolders } from "@/lib/schema"
import { refreshFolderStats } from "@/lib/folder-stats"
import { PREVIEW_FILE_PREFIX, THUMBS_DIR, UPLOAD_FILE_PREFIX } from "@/lib/constants"
import { logger } from "@/lib/logger"

const TEMP_MAX_AGE_MS = 24 * 60 * 60 * 1000

/** Editor/bulk previews, uploads and composite temp dirs left in THUMBS_DIR for over a day. */
function removeStaleTempFiles(): void {
  let entries: string[] = []
  try {
    entries = readdirSync(THUMBS_DIR)
  } catch {
    return
  }
  const cutoff = Date.now() - TEMP_MAX_AGE_MS
  let removed = 0
  for (const name of entries) {
    if (!name.startsWith(PREVIEW_FILE_PREFIX) && !name.startsWith(UPLOAD_FILE_PREFIX) && !name.startsWith("composite-")) continue
    const path = join(THUMBS_DIR, name)
    try {
      if (statSync(path).mtimeMs < cutoff) {
        rmSync(path, { recursive: true, force: true })
        removed++
      }
    } catch {
      // vanished meanwhile
    }
  }
  if (removed) logger.info({ msg: "startup_temp_files_removed", count: removed })
}

export function runStartupTasks(): void {
  const folders = db.select({ id: assetFolders.id }).from(assetFolders).all()
  logger.info({ msg: "startup_backfill_stats", count: folders.length })
  for (const { id } of folders) {
    refreshFolderStats(id)
  }
  removeStaleTempFiles()
}
