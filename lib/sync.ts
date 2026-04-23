// lib/sync.ts
// Server-only module — never import in Client Components.
import { readdirSync } from "fs"
import { join } from "path"
import { and, eq, ne } from "drizzle-orm"
import { db, getAssetFolderById, getSettings } from "@/lib/db"
import { assetFolders, mediaItems, posterMatches, parsePlexKeys, plexCollections, seasonPosterStates } from "@/lib/schema"
import { fetchPlexTmdbMap } from "@/lib/plex"
import { parseDirectoryTitle } from "@/lib/utils"
import { seasonFileRe } from "@/lib/thumbnails"
import {
  findBestCollectionMatch,
  findByImdbId,
  searchMovies,
  searchTv,
  getMovieDetails,
  getTvDetails,
  TmdbConfigError,
  type TmdbMovieDetails,
  type TmdbTvDetails,
} from "@/lib/tmdb"
import { logger } from "@/lib/logger"
import { refreshFolderStats } from "@/lib/folder-stats"

export { TmdbConfigError } from "@/lib/tmdb"

export function upsertSeasonPosterStates(
  folderId: string,
  dirTitle: string,
  fileList: string[],
  seasonsJson: string
): void {
  const entries = (JSON.parse(seasonsJson) as { season_number: number }[]).map((s) => ({
    seasonNumber: s.season_number,
    hasPoster: fileList.some((f) => seasonFileRe(s.season_number).test(f)),
  }))
  db.transaction((tx) => {
    tx.delete(seasonPosterStates)
      .where(and(eq(seasonPosterStates.folderId, folderId), eq(seasonPosterStates.dirTitle, dirTitle)))
      .run()
    for (const entry of entries) {
      tx.insert(seasonPosterStates)
        .values({ folderId, dirTitle, seasonNumber: entry.seasonNumber, hasPoster: entry.hasPoster })
        .run()
    }
  })
}

/**
 * Upserts a media item and its poster match in a single transaction.
 * Used by both syncFolder and plexRecentlyAddedSync.
 */
export function upsertMediaAndMatch(
  folderId: string,
  title: string,
  details: TmdbMovieDetails | TmdbTvDetails,
  matchSource: "plex" | "tmdb-id" | "imdb-id" | "search" | "manual"
): void {
  const now = Date.now()
  db.transaction((tx) => {
    tx.insert(mediaItems)
      .values({ ...details, syncedAt: now })
      .onConflictDoUpdate({
        target: [mediaItems.tmdbId, mediaItems.mediaType],
        set: { ...details, syncedAt: now },
      })
      .run()
    tx.insert(posterMatches)
      .values({ folderId, title, tmdbId: details.tmdbId, mediaType: details.mediaType, matchSource, matchedAt: now })
      .onConflictDoUpdate({
        target: [posterMatches.folderId, posterMatches.title],
        set: { tmdbId: details.tmdbId, mediaType: details.mediaType, matchSource, matchedAt: now },
      })
      .run()
  })
}

/**
 * Upserts a single media item standalone (no transaction, posterMatches untouched).
 * Used by refreshCardData, which deliberately preserves the existing match row.
 */
export function upsertMediaItem(details: TmdbMovieDetails | TmdbTvDetails): void {
  const now = Date.now()
  db.insert(mediaItems)
    .values({ ...details, syncedAt: now })
    .onConflictDoUpdate({
      target: [mediaItems.tmdbId, mediaItems.mediaType],
      set: { ...details, syncedAt: now },
    })
    .run()
}

export type SyncError = { title: string; reason: string }

export type FolderSyncResult = {
  matched: number
  skipped: number
  errors: SyncError[]
}

export type GlobalSyncResult = {
  total: number
  matched: number
  skipped: number
  errors: (SyncError & { folderId: string })[]
}

/**
 * Syncs all unmatched poster directories in one asset folder against TMDB.
 * Priority chain: Plex GUID → embedded tmdb-id → embedded imdb-id → title+year search → collection enrichment → skip.
 *
 * Throws `TmdbConfigError` if no TMDB API key is configured.
 * Throws if the folder is not found.
 */
export async function syncFolder(
  folderId: string,
  force: boolean,
  onProgress?: (increment: number) => void,
  signal?: AbortSignal
): Promise<FolderSyncResult> {
  const folder = getAssetFolderById(folderId)
  if (!folder) throw new Error(`Folder not found: ${folderId}`)

  const settings = getSettings()
  const apiKey = settings?.tmdbApiKey ?? ""
  if (!apiKey) throw new TmdbConfigError()

  const mediaType = folder.type as "movie" | "tv"

  // Collect all subdirectory names from disk
  const allTitles = readdirSync(folder.path, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)

  // Get already-matched titles
  const existingRows = db
    .select({ title: posterMatches.title, matchSource: posterMatches.matchSource })
    .from(posterMatches)
    .where(eq(posterMatches.folderId, folderId))
    .all()
  const matchedSet = new Set(existingRows.map((r) => r.title))
  const manualSet = new Set(existingRows.filter((r) => r.matchSource === "manual").map((r) => r.title))

  // Prune orphaned non-manual rows (in DB but not on disk).
  // Guard: skip if disk is empty — an empty readdirSync result could indicate
  // a temporarily unmounted volume, and we must not mass-delete rows in that case.
  if (allTitles.length > 0) {
    const diskSet = new Set(allTitles)
    const orphanTitles = existingRows
      .filter((r) => r.matchSource !== "manual" && !diskSet.has(r.title))
      .map((r) => r.title)
    if (orphanTitles.length > 0) {
      for (const title of orphanTitles) {
        db.delete(posterMatches)
          .where(and(eq(posterMatches.folderId, folderId), eq(posterMatches.title, title)))
          .run()
      }
      logger.info({ msg: "sync_orphans_pruned", folderId, count: orphanTitles.length })
    }
  }

  const targets = force
    ? allTitles.filter((t) => !manualSet.has(t))
    : allTitles.filter((t) => !matchedSet.has(t))

  logger.info({ msg: "sync_folder_started", folderId, folderLabel: folder.label, force, targets: targets.length, total: allTitles.length })
  const syncT0 = Date.now()

  // Build Plex TMDB map — best-effort; failure is non-fatal
  const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
  let plexMap: Record<string, number> = {}
  if (libraryKeys.length > 0 && settings?.plexUrl && settings.plexToken) {
    try {
      plexMap = await fetchPlexTmdbMap(
        settings.plexUrl.replace(/\/+$/, ""),
        settings.plexToken,
        libraryKeys,
        folder.type
      )
    } catch (err) {
      logger.warn({
        msg: "plex_map_fetch_failed",
        folderId,
        err: err instanceof Error ? err.message : String(err),
      })
      // Non-fatal: fall through to name-based strategies for all dirs
    }
  }

  // Build collection lookup for strategy-"none" directories
  const collectionRows = db
    .select({ id: plexCollections.id, title: plexCollections.title, tmdbId: plexCollections.tmdbId })
    .from(plexCollections)
    .where(eq(plexCollections.folderId, folderId))
    .all()
  const collectionMap = new Map(collectionRows.map((r) => [r.title, { id: r.id, tmdbId: r.tmdbId }]))

  let matched = 0
  let skipped = 0
  const errors: SyncError[] = []

  for (const title of targets) {
    if (signal?.aborted) break
    let resolvedTmdbId: number | null = null
    let matchSource: "plex" | "tmdb-id" | "imdb-id" | "search" | null = null
    const parsed = parseDirectoryTitle(title)

    try {
      // Priority 1: Plex GUID
      if (plexMap[title] != null) {
        resolvedTmdbId = plexMap[title]!
        matchSource = "plex"
      }
      // Priority 2: embedded tmdb-id
      else if (parsed.strategy === "tmdb-id") {
        resolvedTmdbId = parsed.tmdbId
        matchSource = "tmdb-id"
      }
      // Priority 3: embedded imdb-id
      else if (parsed.strategy === "imdb-id") {
        const found = await findByImdbId(parsed.imdbId, mediaType, apiKey)
        resolvedTmdbId = found.tmdbId
        matchSource = "imdb-id"
      }
      // Priority 4: title+year search (auto-pick top result)
      else if (parsed.strategy === "search") {
        const results =
          mediaType === "movie"
            ? await searchMovies(parsed.title, parsed.year, apiKey)
            : await searchTv(parsed.title, parsed.year, apiKey)
        // Hard year guard: if the dir name contains a year, the top result must match it exactly.
        const yearFilteredResults = parsed.year != null
          ? results.filter((r) => r.year === parsed.year)
          : results
        if (yearFilteredResults.length === 0) {
          logger.debug({ msg: "search_year_mismatch", folderId, title, year: parsed.year, topResultYear: results[0]?.year ?? null })
          skipped++
          onProgress?.(1)
          continue
        }
        resolvedTmdbId = yearFilteredResults[0]!.tmdbId
        matchSource = "search"
      }
      // Priority 5: collection enrichment or skip
      else {
        const col = collectionMap.get(title)
        if (col && (force || col.tmdbId === null)) {
          const enriched = await findBestCollectionMatch(title, apiKey)
          if (enriched) {
            db.update(plexCollections)
              .set({ tmdbId: enriched.tmdbId, tmdbPosterPath: enriched.tmdbPosterPath, matchedAt: Date.now() })
              .where(eq(plexCollections.id, col.id))
              .run()
            matched++
            logger.info({ msg: "collection_tmdb_enriched", folderId, title, tmdbId: enriched.tmdbId })
          } else {
            logger.debug({ msg: "collection_tmdb_no_match", folderId, title })
            skipped++
          }
        } else {
          skipped++
        }
        onProgress?.(1)
        continue
      }

      // Fetch full details + persist
      const details =
        mediaType === "movie"
          ? await getMovieDetails(resolvedTmdbId!, apiKey)
          : await getTvDetails(resolvedTmdbId!, apiKey)

      upsertMediaAndMatch(folderId, title, details, matchSource)

      matched++
      onProgress?.(1)
      logger.info({ msg: "dir_synced", folderId, folderLabel: folder.label, dirName: title, tmdbId: resolvedTmdbId, tmdbTitle: details.title, via: matchSource })
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      errors.push({ title, reason })
      onProgress?.(1)
      logger.error({ msg: "dir_sync_failed", folderId, title, reason })
    }
  }

  // TV SEASON PASS
  // After the targets loop, we update season-level poster status for ALL matched TV shows
  // in this folder, even if they were already synced in the past.
  if (mediaType === "tv") {
    const tvMatches = db.select({
      title: posterMatches.title,
      seasons: mediaItems.seasons,
    })
      .from(posterMatches)
      .innerJoin(mediaItems, and(
        eq(posterMatches.tmdbId, mediaItems.tmdbId),
        eq(posterMatches.mediaType, mediaItems.mediaType)
      ))
      .where(eq(posterMatches.folderId, folderId))
      .all()

    for (const match of tvMatches) {
      if (!match.seasons) continue
      try {
        const fileList = readdirSync(join(folder.path, match.title))
        upsertSeasonPosterStates(folderId, match.title, fileList, match.seasons)
      } catch (err) {
        logger.error({ msg: "season_pass_failed", folderId, title: match.title, err: err instanceof Error ? err.message : String(err) })
      }
    }
  }

  refreshFolderStats(folderId)
  logger.info({ msg: "sync_folder_completed", folderId, folderLabel: folder.label, targets: targets.length, matched, skipped, errors: errors.length, ms: Date.now() - syncT0 })
  return { matched, skipped, errors }
}

/**
 * Syncs all registered asset folders sequentially.
 * Throws `TmdbConfigError` if no TMDB API key is set.
 */
export async function syncAllFolders(
  force: boolean,
  onProgress?: (current: number, total: number) => void,
  signal?: AbortSignal
): Promise<GlobalSyncResult> {
  const settings = getSettings()
  if (!settings?.tmdbApiKey) throw new TmdbConfigError()

  const folders = db.select({ id: assetFolders.id }).from(assetFolders).all()

  if (force) {
    const deleted = db.delete(posterMatches)
      .where(ne(posterMatches.matchSource, "manual"))
      .run()
    logger.info({ msg: "library_resync_destructive", rowsDeleted: deleted.changes })
  }

  // Pre-pass: count total targets across all folders (fast — readdir + DB filter, no TMDB calls)
  let grandTotal = 0
  for (const { id: fid } of folders) {
    const f = getAssetFolderById(fid)
    if (!f) continue
    try {
      const existing = db
        .select({ title: posterMatches.title, matchSource: posterMatches.matchSource })
        .from(posterMatches)
        .where(eq(posterMatches.folderId, fid))
        .all()
      const matchedSet = new Set(existing.map((r) => r.title))
      const manualSet = new Set(existing.filter((r) => r.matchSource === "manual").map((r) => r.title))
      const dirs = readdirSync(f.path, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
      grandTotal += force
        ? dirs.filter((t) => !manualSet.has(t)).length
        : dirs.filter((t) => !matchedSet.has(t)).length
    } catch {
      // folder unreadable — will fail gracefully in main loop
    }
  }
  onProgress?.(0, grandTotal)

  let totalMatched = 0
  let totalSkipped = 0
  const allErrors: (SyncError & { folderId: string })[] = []
  let processed = 0

  for (const { id } of folders) {
    if (signal?.aborted) break
    try {
      const result = await syncFolder(id, force, () => {
        onProgress?.(++processed, grandTotal)
      }, signal)
      totalMatched += result.matched
      totalSkipped += result.skipped
      allErrors.push(...result.errors.map((e) => ({ ...e, folderId: id })))
    } catch (err) {
      // Folder-level failure (not dir-level) — use sentinel title "__folder__"
      const reason = err instanceof Error ? err.message : String(err)
      allErrors.push({ folderId: id, title: "__folder__", reason })
      logger.error({ msg: "folder_sync_failed", folderId: id, reason })
    }
  }

  return {
    total: folders.length,
    matched: totalMatched,
    skipped: totalSkipped,
    errors: allErrors,
  }
}
