// lib/media-refresh.ts
// Server-only module — never import in Client Components.
import { readdirSync, existsSync, unlinkSync } from "fs"
import { and, eq } from "drizzle-orm"
import { db, getAssetFolderById, getSettings } from "@/lib/db"
import { posterMatches, seasonPosterStates, plexCollections, parsePlexKeys } from "@/lib/schema"
import { getMovieDetails, getTvDetails, getCollectionDetails, TmdbConfigError } from "@/lib/tmdb"
import { fetchPlexCollectionMembers, fetchPlexCollections } from "@/lib/plex"
import { replaceCollectionMembersInTx, sanitizeDirName } from "@/lib/plex-collection-sync"
import { upsertMediaItem, upsertSeasonPosterStates } from "@/lib/sync"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { thumbCachePath } from "@/lib/thumbnails"
import { logger } from "@/lib/logger"

export { TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"

const SEASON_RE = /^Season(\d+)\./i

type SeasonEntry = { seasonNumber: number; hasPoster: boolean }

export async function refreshCardData(folderId: string, rawTitle: string, bypassCache = false): Promise<void> {
  // 1. Load folder
  const folder = getAssetFolderById(folderId)
  if (!folder) throw new Error("NOT_FOUND")

  // 2. Sanitize path
  const result = sanitizeTitlePath(rawTitle, folder.path)
  if (!result.ok) {
    throw Object.assign(new Error("INVALID_PATH"), { status: result.status })
  }
  const { decodedTitle, titleDir } = result

  // 3. Scan dir — treat ENOENT as empty list and continue
  let fileList: string[] = []
  try {
    fileList = readdirSync(titleDir)
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err
    logger.debug({ msg: "refresh_dir_missing", folderId, decodedTitle })
  }

  // 4. Delete cached thumb
  const cachePath = thumbCachePath(folderId, decodedTitle)
  if (existsSync(cachePath)) {
    logger.debug({ msg: "refresh_thumb_deleted", folderId, decodedTitle })
    unlinkSync(cachePath)
  }

  // Collection branch — early exit for plexCollection titles
  const collectionRow = db
    .select()
    .from(plexCollections)
    .where(and(eq(plexCollections.folderId, folderId), eq(plexCollections.title, decodedTitle)))
    .get()

  if (collectionRow) {
    const settings = getSettings()

    // Re-fetch members from Plex. Plex gives a collection a new ratingKey when it is
    // rebuilt (Kometa does this), so a 404 means: find it again by name and keep the
    // new key. Plex trouble never fails the refresh; the stored members stay.
    if (collectionRow.plexRatingKey && settings?.plexUrl && settings?.plexToken) {
      const { plexUrl, plexToken } = settings
      try {
        let ratingKey = collectionRow.plexRatingKey
        let members
        try {
          members = await fetchPlexCollectionMembers(plexUrl, plexToken, ratingKey)
        } catch (err) {
          if (!(err instanceof Error && /HTTP 404/.test(err.message))) throw err
          const newKey = await findCollectionKey(folderId, decodedTitle, plexUrl, plexToken)
          if (!newKey) throw err
          logger.info({ msg: "collection_rating_key_updated", folderId, title: decodedTitle, from: ratingKey, to: newKey })
          ratingKey = newKey
          db.update(plexCollections).set({ plexRatingKey: newKey }).where(eq(plexCollections.id, collectionRow.id)).run()
          members = await fetchPlexCollectionMembers(plexUrl, plexToken, ratingKey)
        }
        db.transaction((tx) => replaceCollectionMembersInTx(tx, collectionRow.id, members))
      } catch (err) {
        logger.warn({ msg: "collection_members_refresh_skipped", folderId, title: decodedTitle, err: err instanceof Error ? err.message : String(err) })
      }
    }

    // Re-fetch TMDB poster path
    if (collectionRow.tmdbId && settings?.tmdbApiKey) {
      const details = await getCollectionDetails(collectionRow.tmdbId, settings.tmdbApiKey, bypassCache)
      db.update(plexCollections)
        .set({ tmdbPosterPath: details.tmdbPosterPath })
        .where(eq(plexCollections.id, collectionRow.id))
        .run()
    }

    logger.info({ msg: "collection_refreshed", folderId, title: decodedTitle })
    return
  }

  // 5. Load match
  const match = db
    .select()
    .from(posterMatches)
    .where(and(eq(posterMatches.folderId, folderId), eq(posterMatches.title, decodedTitle)))
    .get()

  // 6. TMDB re-fetch and season state update

  if (match) {
    // 7. TMDB re-fetch
    const settings = getSettings()
    if (!settings?.tmdbApiKey) throw new TmdbConfigError()

    logger.debug({ msg: "refresh_tmdb_fetch", folderId, decodedTitle, tmdbId: match.tmdbId, mediaType: match.mediaType })

    // Upsert mediaItems only — never touch posterMatches
    if (match.mediaType === "movie") {
      const movieDetails = await getMovieDetails(match.tmdbId, settings.tmdbApiKey, bypassCache)
      upsertMediaItem(movieDetails)
    } else {
      const tvDetails = await getTvDetails(match.tmdbId, settings.tmdbApiKey, bypassCache)
      upsertMediaItem(tvDetails)
      upsertSeasonPosterStates(folderId, decodedTitle, fileList, tvDetails.seasons ?? "[]")
    }
  }

  // For unmatched or matched movie: only rows for season files that actually exist
  if (!match || match.mediaType === "movie") {
    const seasonEntries: SeasonEntry[] = []
    for (const f of fileList) {
      const m = SEASON_RE.exec(f)
      if (m) {
        const n = Number(m[1])
        if (!seasonEntries.some((e) => e.seasonNumber === n)) {
          seasonEntries.push({ seasonNumber: n, hasPoster: true })
        }
      }
    }
    db.transaction((tx) => {
      tx.delete(seasonPosterStates)
        .where(and(eq(seasonPosterStates.folderId, folderId), eq(seasonPosterStates.dirTitle, decodedTitle)))
        .run()
      for (const entry of seasonEntries) {
        tx.insert(seasonPosterStates)
          .values({ folderId, dirTitle: decodedTitle, seasonNumber: entry.seasonNumber, hasPoster: entry.hasPoster })
          .run()
      }
    })
  }

  logger.debug({ msg: "refresh_card_completed", folderId, decodedTitle })
}

/** The current ratingKey of the folder's Plex collection whose folder name is `dirTitle`. */
async function findCollectionKey(folderId: string, dirTitle: string, plexUrl: string, plexToken: string): Promise<string | null> {
  const folder = getAssetFolderById(folderId)
  for (const key of parsePlexKeys(folder?.plexLibraryKeys)) {
    const found = (await fetchPlexCollections(plexUrl, plexToken, key)).find((c) => sanitizeDirName(c.title) === dirTitle)
    if (found) return found.ratingKey
  }
  return null
}
