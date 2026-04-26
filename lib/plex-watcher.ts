// lib/plex-watcher.ts — server-only
import { mkdir } from "fs/promises"
import { join } from "path"
import { eq, and } from "drizzle-orm"
import { db, getSettings } from "@/lib/db"
import { assetFolders, posterMatches, scheduledTasks, parsePlexKeys } from "@/lib/schema"
import { fetchRecentlyAdded, parseTmdbGuid } from "@/lib/plex"
import { getMovieDetails, getTvDetails } from "@/lib/tmdb"
import { upsertMediaAndMatch } from "@/lib/sync"
import { getUnixTime, subMinutes, subDays, fromUnixTime } from "date-fns"
import { logger } from "@/lib/logger"
import { refreshFolderStats } from "@/lib/folder-stats"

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
    ? getUnixTime(subMinutes(new Date(taskRow.lastRunAt), 10))
    : getUnixTime(subDays(new Date(), 1))

  const sinceIso = fromUnixTime(sinceSeconds).toISOString()
  logger.info({ msg: "plex_watcher_start", sinceSeconds, sinceIso })

  const folders = db
    .select()
    .from(assetFolders)
    .all()
    .filter((f) => f.plexLibraryKeys)

  // Pass 1: fetch all recently-added items across all folders/keys to get a
  // fixed total before processing begins — prevents premature 100% flashes.
  type PendingItem = { folder: typeof folders[number]; dirName: string; guids: string[] }
  const pending: PendingItem[] = []

  for (const folder of folders) {
    if (signal.aborted) break
    const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
    if (libraryKeys.length === 0) continue
    if (folder.type === "collection") continue

    for (const key of libraryKeys) {
      if (signal.aborted) break
      logger.debug({ msg: "plex_watcher_fetching", folderId: folder.id, libraryKey: key })
      try {
        const items = await fetchRecentlyAdded(plexUrl, plexToken, key, sinceSeconds, folder.type)
        logger.info({ msg: "plex_watcher_section_fetched", folderId: folder.id, libraryKey: key, count: items.length })
        for (const item of items) pending.push({ folder, ...item })
      } catch (err) {
        logger.warn({
          msg: "plex_recently_added_fetch_failed",
          folderId: folder.id,
          libraryKey: key,
          err: err instanceof Error ? err.message : String(err),
        })
      }
    }
  }

  const total = pending.length
  let processed = 0
  let matched = 0
  let skipped = 0
  let errors = 0

  onProgress(0, total)

  // Pass 2: process all items against the fixed total.
  for (const { folder, dirName, guids } of pending) {
    if (signal.aborted) break
    try {
      // Skip manually matched titles
      const existing = db
        .select({ matchSource: posterMatches.matchSource })
        .from(posterMatches)
        .where(and(eq(posterMatches.folderId, folder.id), eq(posterMatches.title, dirName)))
        .get()

      if (existing?.matchSource === "manual") {
        logger.debug({ msg: "plex_watcher_skip_manual", folderId: folder.id, title: dirName })
        skipped++
        processed++
        onProgress(processed, total)
        continue
      }

      // Create directory — no-op if it already exists
      const dirPath = join(folder.path, dirName)
      let dirCreated = false
      try {
        await mkdir(dirPath, { recursive: false })
        dirCreated = true
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err
      }
      if (dirCreated) {
        logger.info({ msg: "plex_watcher_dir_created", folderId: folder.id, title: dirName, path: dirPath })
      }

      // Match via Plex TMDB GUID if available
      const tmdbId = parseTmdbGuid(guids)
      if (tmdbId === null) {
        logger.debug({ msg: "plex_watcher_skip_no_guid", folderId: folder.id, title: dirName, guids })
        skipped++
        processed++
        onProgress(processed, total)
        continue
      }

      const mediaType = folder.type
      const details =
        mediaType === "movie"
          ? await getMovieDetails(tmdbId, apiKey)
          : await getTvDetails(tmdbId, apiKey)

      upsertMediaAndMatch(folder.id, dirName, details, "plex")
      logger.info({ msg: "plex_watcher_matched", folderId: folder.id, title: dirName, tmdbId, tmdbTitle: details.title, mediaType })
      matched++
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      logger.warn({ msg: "plex_watcher_item_failed", folderId: folder.id, title: dirName, reason })
      errors++
    }

    processed++
    onProgress(processed, total)
  }

  const seenFolderIds = [...new Set(pending.map((p) => p.folder.id))]
  for (const fid of seenFolderIds) {
    refreshFolderStats(fid)
  }

  logger.info({ msg: "plex_watcher_done", processed, matched, skipped, errors, sinceIso })
}
