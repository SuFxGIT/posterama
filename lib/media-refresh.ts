// lib/media-refresh.ts
// Server-only module — never import in Client Components.
import { readdirSync, existsSync, unlinkSync } from "fs"
import { and, eq } from "drizzle-orm"
import { db, getAssetFolderById, getSettings } from "@/lib/db"
import { posterMatches, seasonPosterStates } from "@/lib/schema"
import { getMovieDetails, getTvDetails, TmdbConfigError } from "@/lib/tmdb"
import { upsertMediaItem } from "@/lib/sync"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { thumbCachePath, seasonFileRe } from "@/lib/thumbnails"
import { logger } from "@/lib/logger"

export { TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"

const SEASON_RE = /^Season(\d+)\./i

type SeasonEntry = { seasonNumber: number; hasPoster: boolean }
type TmdbSeason = { season_number: number }

export async function refreshCardData(folderId: string, rawTitle: string): Promise<void> {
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

  // 5. Load match
  const match = db
    .select()
    .from(posterMatches)
    .where(and(eq(posterMatches.folderId, folderId), eq(posterMatches.title, decodedTitle)))
    .get()

  // 6. Determine season entries
  const seasonEntries: SeasonEntry[] = []

  if (match) {
    // 7. TMDB re-fetch
    const settings = getSettings()
    if (!settings?.tmdbApiKey) throw new TmdbConfigError()

    logger.debug({ msg: "refresh_tmdb_fetch", folderId, decodedTitle, tmdbId: match.tmdbId, mediaType: match.mediaType })

    // Upsert mediaItems only — never touch posterMatches
    if (match.mediaType === "movie") {
      const movieDetails = await getMovieDetails(match.tmdbId, settings.tmdbApiKey)
      upsertMediaItem(movieDetails)
    } else {
      const tvDetails = await getTvDetails(match.tmdbId, settings.tmdbApiKey)
      upsertMediaItem(tvDetails)
      const tmdbSeasons = JSON.parse(tvDetails.seasons ?? "[]") as TmdbSeason[]
      for (const s of tmdbSeasons) {
        const re = seasonFileRe(s.season_number)
        seasonEntries.push({
          seasonNumber: s.season_number,
          hasPoster: fileList.some((f) => re.test(f)),
        })
      }
    }
  }

  // For unmatched or matched movie: only rows for season files that actually exist
  if (!match || match.mediaType === "movie") {
    for (const f of fileList) {
      const m = SEASON_RE.exec(f)
      if (m) {
        const n = Number(m[1])
        if (!seasonEntries.some((e) => e.seasonNumber === n)) {
          seasonEntries.push({ seasonNumber: n, hasPoster: true })
        }
      }
    }
  }

  // 8. Upsert season_poster_states — full replace
  db.transaction((tx) => {
    tx
      .delete(seasonPosterStates)
      .where(
        and(
          eq(seasonPosterStates.folderId, folderId),
          eq(seasonPosterStates.dirTitle, decodedTitle)
        )
      )
      .run()
    for (const entry of seasonEntries) {
      tx
        .insert(seasonPosterStates)
        .values({
          folderId,
          dirTitle: decodedTitle,
          seasonNumber: entry.seasonNumber,
          hasPoster: entry.hasPoster,
        })
        .run()
    }
  })

  logger.debug({ msg: "refresh_card_completed", folderId, decodedTitle, seasons: seasonEntries.length })
}
