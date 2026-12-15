// lib/folder-stats.ts — server-only
import { readdirSync, existsSync } from "fs"
import { join } from "path"
import { eq, sql } from "drizzle-orm"
import { db, getAssetFolderById } from "@/lib/db"
import { assetFolders, posterMatches, plexCollections } from "@/lib/schema"
import { POSTER_FILENAMES } from "@/lib/posters"
import { logger } from "@/lib/logger"

export function refreshFolderStats(folderId: string): void {
  try {
    const folder = getAssetFolderById(folderId)
    if (!folder) return

    let total = 0
    let withPoster = 0

    try {
      const entries = readdirSync(folder.path, { withFileTypes: true })
      const dirs = entries.filter((e) => e.isDirectory())
      total = dirs.length
      for (const e of dirs) {
        const hasP = POSTER_FILENAMES.some((name) =>
          existsSync(join(folder.path, e.name, name))
        )
        if (hasP) withPoster++
      }
    } catch (err) {
      logger.warn({
        msg: "folder_stats_readdir_failed",
        folderId,
        err: err instanceof Error ? err.message : String(err),
      })
      total = 0
      withPoster = 0
    }

    const matchedRow = db
      .select({ value: sql<number>`COUNT(*)` })
      .from(posterMatches)
      .where(eq(posterMatches.folderId, folderId))
      .get()
    const matched = matchedRow?.value ?? 0

    const collectionRow = db
      .select({ value: sql<number>`COUNT(*)` })
      .from(plexCollections)
      .where(eq(plexCollections.folderId, folderId))
      .get()
    const collections = collectionRow?.value ?? 0

    db.update(assetFolders)
      .set({
        totalCount:      total,
        matchedCount:    matched,
        // max: matches outlive a missing or emptied folder
        unmatchedCount:  Math.max(0, total - matched),
        withPosterCount: withPoster,
        collectionCount: collections,
      })
      .where(eq(assetFolders.id, folderId))
      .run()
  } catch (err) {
    logger.warn({
      msg: "folder_stats_refresh_failed",
      folderId,
      err: err instanceof Error ? err.message : String(err),
    })
  }
}
