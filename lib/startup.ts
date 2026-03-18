// lib/startup.ts — server-only. Call once at process start, after migrations.
import { db } from "@/lib/db"
import { assetFolders } from "@/lib/schema"
import { refreshFolderStats } from "@/lib/folder-stats"
import { logger } from "@/lib/logger"

export function runStartupTasks(): void {
  const folders = db.select({ id: assetFolders.id }).from(assetFolders).all()
  logger.info({ msg: "startup_backfill_stats", count: folders.length })
  for (const { id } of folders) {
    refreshFolderStats(id)
  }
}
