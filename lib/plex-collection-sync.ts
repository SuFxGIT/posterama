// lib/plex-collection-sync.ts — server-only
import { mkdir } from "fs/promises"
import { join } from "path"
import { eq, and, notInArray, sql } from "drizzle-orm"
import { nanoid } from "nanoid"
import { db, getSettings } from "@/lib/db"
import { assetFolders, plexCollections, collectionMembers, parsePlexKeys, type AssetFolder } from "@/lib/schema"
import { fetchPlexCollections, fetchPlexCollectionMembers, type PlexCollectionMember } from "@/lib/plex"
import { findBestCollectionMatch } from "@/lib/tmdb"
import { logger } from "@/lib/logger"
import { refreshFolderStats } from "@/lib/folder-stats"

/**
 * The asset folder name Kometa uses for a collection title: characters Windows
 * forbids in file names are dropped and trailing dots and spaces trimmed
 * ("Mission: Impossible" → "Mission Impossible", "Before..." → "Before").
 */
export function sanitizeDirName(title: string): string {
  // eslint-disable-next-line no-control-regex
  const name = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, "").trim().replace(/[. ]+$/, "")
  return name || "_"
}

/**
 * Stored member titles, unique within a collection. Remakes share a title
 * (Scream 1996 and 2022), so repeats get their year, then a counter.
 */
export function uniqueMemberTitles(members: Array<{ title: string; year?: number | null }>): string[] {
  const counts = new Map<string, number>()
  for (const m of members) counts.set(m.title, (counts.get(m.title) ?? 0) + 1)
  const used = new Set<string>()
  return members.map((m) => {
    let name = (counts.get(m.title) ?? 0) > 1 && m.year ? `${m.title} (${m.year})` : m.title
    for (let n = 2; used.has(name); n++) name = `${m.title} (${m.year ? `${m.year}, ` : ""}${n})`
    used.add(name)
    return name
  })
}

/** Replaces all collectionMembers rows for a collection inside an existing transaction. */
export function replaceCollectionMembersInTx(
  tx: Pick<typeof db, "delete" | "insert">,
  collectionId: string,
  members: PlexCollectionMember[]
): void {
  tx.delete(collectionMembers).where(eq(collectionMembers.collectionId, collectionId)).run()
  const titles = uniqueMemberTitles(members)
  members.forEach(({ tmdbId, mediaType }, i) => {
    tx.insert(collectionMembers)
      .values({ collectionId, memberTitle: titles[i], memberTmdbId: tmdbId, memberMediaType: mediaType })
      .run()
  })
}

/**
 * Returns a map of Plex library key → the first collection-type folder that claims it.
 * Keys assigned to a collection-type folder are "claimed" — non-collection folders
 * should skip them so collection dirs are only created under the dedicated folder.
 *
 * The map value (the claiming folder) is exposed so callers can look up the
 * destination folder by key, not just test for membership.
 */
export function getClaimedLibraryKeys(folders: AssetFolder[]): Map<string, AssetFolder> {
  const map = new Map<string, AssetFolder>()
  for (const folder of folders) {
    if (folder.type !== "collection") continue
    for (const key of parsePlexKeys(folder.plexLibraryKeys)) {
      if (!map.has(key)) map.set(key, folder)
    }
  }
  return map
}

export async function plexCollectionSync(
  signal: AbortSignal,
  onProgress: (current: number, total: number) => void
): Promise<void> {
  const settings = getSettings()
  if (!settings?.plexUrl || !settings.plexToken) {
    logger.info({ msg: "plex_collection_sync_skipped", reason: "plex_not_configured" })
    return
  }

  const apiKey = settings.tmdbApiKey ?? ""
  const plexUrl = settings.plexUrl.replace(/\/+$/, "")
  const { plexToken } = settings

  const folders = db.select().from(assetFolders).all().filter((f) => f.plexLibraryKeys)
  const claimedByCollectionFolder = getClaimedLibraryKeys(folders)

  // Pass 1: collect all pending collections; track folders with fully successful fetches
  type PendingItem = {
    folder: typeof folders[number]
    title: string
    ratingKey: string
    summary: string | null
  }
  const pending: PendingItem[] = []
  const syncedFolders = new Set<string>()

  for (const folder of folders) {
    if (signal.aborted) break
    const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
    if (libraryKeys.length === 0) continue

    let allFetched = true
    for (const key of libraryKeys) {
      if (signal.aborted) break
      if (folder.type !== "collection" && claimedByCollectionFolder.has(key)) {
        logger.debug({ msg: "plex_collection_sync_key_skipped_claimed", folderId: folder.id, libraryKey: key })
        // Skipping a key is not a fetch failure — allFetched stays true so the
        // stale-cleanup pass removes any legacy collection rows for this folder.
        continue
      }
      logger.debug({ msg: "plex_collection_sync_fetching", folderId: folder.id, libraryKey: key })
      try {
        const items = await fetchPlexCollections(plexUrl, plexToken, key)
        logger.info({
          msg: "plex_collection_sync_section_fetched",
          folderId: folder.id,
          libraryKey: key,
          count: items.length,
        })
        for (const item of items) pending.push({ folder, ...item })
      } catch (err) {
        allFetched = false
        logger.warn({
          msg: "plex_collection_sync_fetch_failed",
          folderId: folder.id,
          libraryKey: key,
          err: err instanceof Error ? err.message : String(err),
        })
      }
    }
    if (allFetched) syncedFolders.add(folder.id)
  }

  const total = pending.length
  let processed = 0
  let matched = 0
  let errors = 0

  onProgress(0, total)
  logger.info({ msg: "plex_collection_sync_start", total })

  // Pass 2: process each collection against the fixed total
  for (const { folder, title, ratingKey, summary } of pending) {
    if (signal.aborted) break
    try {
      // Sanitize title for use as a filesystem directory name.
      // Plex collection titles can contain '/' (e.g. "28 Days/Weeks/Years Later"),
      // which path.join would interpret as a path separator.
      const dirName = sanitizeDirName(title)

      // Create directory — no-op if already exists
      const dirPath = join(folder.path, dirName)
      try {
        await mkdir(dirPath, { recursive: false })
        logger.info({
          msg: "plex_collection_dir_created",
          folderId: folder.id,
          title: dirName,
          path: dirPath,
        })
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err
      }

      // Fetch member movies from Plex (paginated)
      const members = await fetchPlexCollectionMembers(plexUrl, plexToken, ratingKey)

      // Optional TMDB exact-match enrichment (non-blocking)
      const enriched = await findBestCollectionMatch(title, apiKey)
      if (enriched) {
        logger.info({
          msg: "plex_collection_tmdb_matched",
          folderId: folder.id,
          title,
          tmdbId: enriched.tmdbId,
        })
      } else {
        logger.debug({ msg: "plex_collection_tmdb_no_match", folderId: folder.id, title })
      }

      // Upsert collection row + replace members in one atomic transaction.
      // Store dirName (filesystem-safe) as title — it's the key that matches e.name in the poster API.
      db.transaction((tx) => {
        const row = tx
          .insert(plexCollections)
          .values({
            id: nanoid(),
            folderId: folder.id,
            title: dirName,
            plexRatingKey: ratingKey,
            summary: summary ?? null,
            tmdbId: enriched?.tmdbId ?? null,
            tmdbPosterPath: enriched?.tmdbPosterPath ?? null,
            matchedAt: Date.now(),
          })
          .onConflictDoUpdate({
            target: [plexCollections.folderId, plexCollections.title],
            set: {
              plexRatingKey: ratingKey,
              summary: summary ?? null,
              // An existing TMDB link (often a manual match) is kept; the automatic
              // match only fills a collection that has none. SQLite evaluates every
              // SET expression against the old row, so both columns read the old link.
              tmdbId: sql`COALESCE(${plexCollections.tmdbId}, excluded.tmdb_id)`,
              tmdbPosterPath: sql`CASE WHEN ${plexCollections.tmdbId} IS NULL THEN excluded.tmdb_poster_path ELSE ${plexCollections.tmdbPosterPath} END`,
              matchedAt: Date.now(),
            },
          })
          .returning({ id: plexCollections.id })
          .get()

        if (!row) throw new Error("upsert returned no row")
        const collectionId = row.id

        replaceCollectionMembersInTx(tx, collectionId, members)
      })

      logger.info({
        msg: "plex_collection_synced",
        folderId: folder.id,
        title: dirName,
        memberCount: members.length,
        hasTmdb: enriched !== null,
      })
      matched++
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      logger.warn({
        msg: "plex_collection_sync_item_failed",
        folderId: folder.id,
        title,
        reason,
      })
      errors++
    }

    processed++
    onProgress(processed, total)
  }

  // Stale cleanup: remove DB rows for collections no longer in Plex.
  // Only runs for folders where all library key fetches succeeded (syncedFolders).
  for (const folderId of syncedFolders) {
    if (signal.aborted) break
    const seenTitles = pending.filter((p) => p.folder.id === folderId).map((p) => sanitizeDirName(p.title))

    const result =
      seenTitles.length > 0
        ? db
            .delete(plexCollections)
            .where(
              and(
                eq(plexCollections.folderId, folderId),
                notInArray(plexCollections.title, seenTitles)
              )
            )
            .run()
        : db.delete(plexCollections).where(eq(plexCollections.folderId, folderId)).run()

    if (result.changes > 0) {
      logger.info({ msg: "plex_collection_stale_deleted", folderId, count: result.changes })
    } else {
      logger.debug({ msg: "plex_collection_stale_none", folderId })
    }
  }

  const allFolderIds = new Set([...syncedFolders, ...pending.map((p) => p.folder.id)])
  for (const fid of allFolderIds) {
    refreshFolderStats(fid)
  }

  logger.info({ msg: "plex_collection_sync_done", processed, matched, errors })
}
