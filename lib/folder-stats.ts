// lib/folder-stats.ts — server-only
import { readdirSync, existsSync } from "fs"
import { join } from "path"
import { and, eq, sql } from "drizzle-orm"
import { db, getAssetFolderById } from "@/lib/db"
import { assetFolders, mediaItems, posterMatches, plexCollections } from "@/lib/schema"
import { POSTER_FILENAMES } from "@/lib/posters"
import { logger } from "@/lib/logger"

export function refreshFolderStats(folderId: string): void {
  try {
    const folder = getAssetFolderById(folderId)
    if (!folder) return

    let total = 0
    let withPoster = 0
    let dirNames: string[] = []

    try {
      const entries = readdirSync(folder.path, { withFileTypes: true })
      const dirs = entries.filter((e) => e.isDirectory())
      total = dirs.length
      dirNames = dirs.map((e) => e.name)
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

    // Matched the way the grid's Matched/Unmatched filter sees it: a folder
    // with a TMDB match, or one a Plex collection uses. Counting only TMDB
    // matches made every collection folder "unmatched" (212 in Movies while
    // the grid showed 1).
    const matchedTitles = new Set(
      db.select({ title: posterMatches.title }).from(posterMatches)
        .innerJoin(mediaItems, and(eq(posterMatches.tmdbId, mediaItems.tmdbId),
                                   eq(posterMatches.mediaType, mediaItems.mediaType)))
        .where(eq(posterMatches.folderId, folderId)).all().map((r) => r.title)
    )
    const collectionTitles = new Set(
      db.select({ title: plexCollections.title }).from(plexCollections)
        .where(eq(plexCollections.folderId, folderId)).all().map((r) => r.title)
    )
    const matched = dirNames.filter((n) => matchedTitles.has(n) || collectionTitles.has(n)).length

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
        unmatchedCount:  total - matched,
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
