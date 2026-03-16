// lib/plex-watcher.ts — server-only
import { mkdir } from "fs/promises"
import { join } from "path"
import { eq, and } from "drizzle-orm"
import { db, getSettings } from "@/lib/db"
import { assetFolders, posterMatches, scheduledTasks, parsePlexKeys } from "@/lib/schema"
import { fetchRecentlyAdded } from "@/lib/plex"
import { getMovieDetails, getTvDetails } from "@/lib/tmdb"
import { upsertMediaAndMatch } from "@/lib/sync"
import { logger } from "@/lib/logger"

export async function plexRecentlyAddedSync(
  signal: AbortSignal,
  onProgress: (current: number, total: number) => void
): Promise<void> {
  const settings = getSettings()
  if (!settings?.plexUrl || !settings.plexToken) {
    logger.info({ msg: "plex_watcher_skipped", reason: "plex_not_configured" })
    return
  }
  const apiKey = settings.tmdbApiKey ?? ""
  if (!apiKey) {
    logger.info({ msg: "plex_watcher_skipped", reason: "tmdb_not_configured" })
    return
  }

  const plexUrl = settings.plexUrl.replace(/\/+$/, "")
  const { plexToken } = settings

  // Use lastRunAt of this task as the since-timestamp (epoch seconds)
  const taskRow = db
    .select({ lastRunAt: scheduledTasks.lastRunAt })
    .from(scheduledTasks)
    .where(eq(scheduledTasks.id, "plex-recently-added"))
    .get()
  const sinceSeconds = taskRow?.lastRunAt
    ? Math.floor(taskRow.lastRunAt / 1000)
    : Math.floor(Date.now() / 1000) - 86400 // fallback: last 24 h on first run

  const folders = db
    .select()
    .from(assetFolders)
    .all()
    .filter((f) => f.plexLibraryKeys)

  let processed = 0

  for (const folder of folders) {
    if (signal.aborted) break
    const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
    if (libraryKeys.length === 0) continue

    for (const key of libraryKeys) {
      if (signal.aborted) break
      let items: Array<{ dirName: string; guids: string[] }>
      try {
        items = await fetchRecentlyAdded(plexUrl, plexToken, key, sinceSeconds)
      } catch (err) {
        logger.warn({
          msg: "plex_recently_added_fetch_failed",
          folderId: folder.id,
          key,
          err: err instanceof Error ? err.message : String(err),
        })
        continue
      }

      onProgress(processed, processed + items.length)

      for (const { dirName, guids } of items) {
        if (signal.aborted) break
        try {
          // Skip manually matched titles
          const existing = db
            .select({ matchSource: posterMatches.matchSource })
            .from(posterMatches)
            .where(and(eq(posterMatches.folderId, folder.id), eq(posterMatches.title, dirName)))
            .get()

          if (existing?.matchSource === "manual") {
            processed++
            onProgress(processed, processed)
            continue
          }

          // Create directory — no-op if it already exists
          const dirPath = join(folder.path, dirName)
          try {
            await mkdir(dirPath, { recursive: false })
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err
          }

          // Match via Plex TMDB GUID if available
          const tmdbGuid = guids.find((g) => g.startsWith("tmdb://"))
          if (!tmdbGuid) {
            processed++
            onProgress(processed, processed)
            continue
          }

          const tmdbId = parseInt(tmdbGuid.slice("tmdb://".length), 10)
          if (!Number.isFinite(tmdbId)) {
            processed++
            onProgress(processed, processed)
            continue
          }

          const mediaType = folder.type as "movie" | "tv"
          const details =
            mediaType === "movie"
              ? await getMovieDetails(tmdbId, apiKey)
              : await getTvDetails(tmdbId, apiKey)

          upsertMediaAndMatch(folder.id, dirName, details, "plex")
          logger.info({ msg: "plex_watcher_matched", folderId: folder.id, title: dirName, tmdbId })
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err)
          logger.error({ msg: "plex_watcher_item_failed", folderId: folder.id, title: dirName, reason })
        }

        processed++
        onProgress(processed, processed)
      }
    }
  }

  logger.info({ msg: "plex_watcher_done", processed })
}
