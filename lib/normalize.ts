// lib/normalize.ts — server-only module — never import in Client Components.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmdirSync,
  unlinkSync,
} from "fs"
import { join } from "path"
import { and, eq } from "drizzle-orm"
import { db, getSettings } from "@/lib/db"
import { assetFolders, posterMatches, parsePlexKeys } from "@/lib/schema"
import { fetchPlexTmdbMap } from "@/lib/plex"
import { POSTER_FILENAMES } from "@/lib/posters"
import { refreshFolderStats } from "@/lib/folder-stats"
import { logger } from "@/lib/logger"

export type NormalizeResult = {
  renamed: number     // single dirs renamed to match Plex canonical name
  merged: number      // stale dirs successfully merged into canonical
  skipped: number     // dirs/groups skipped due to errors
  conflicts: number   // stale dirs skipped because both dirs have a poster
}

export async function normalizeFolders(
  signal?: AbortSignal,
  onProgress?: (current: number, total: number) => void
): Promise<NormalizeResult> {
  const folders = db.select().from(assetFolders).all()
  const total = folders.length
  let current = 0
  onProgress?.(0, total)

  let renamed = 0
  let merged = 0
  let skipped = 0
  let conflicts = 0

  for (const folder of folders) {
    signal?.throwIfAborted()

    const rows = db
      .select()
      .from(posterMatches)
      .where(eq(posterMatches.folderId, folder.id))
      .all()

    const settings = getSettings()
    const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
    if (!settings?.plexUrl || !settings.plexToken || libraryKeys.length === 0) {
      logger.info({ msg: "normalize_skipped_no_plex", folderId: folder.id })
      onProgress?.(++current, total)
      continue
    }

    const folderType = folder.type as "movie" | "tv"
    const baseUrl = settings.plexUrl.replace(/\/+$/, "")

    let plexMap: Record<string, number>
    try {
      plexMap = await fetchPlexTmdbMap(baseUrl, settings.plexToken, libraryKeys, folderType)
    } catch (err) {
      logger.error({
        msg: "normalize_plex_map_failed",
        folderId: folder.id,
        err: err instanceof Error ? err.message : String(err),
      })
      skipped++
      onProgress?.(++current, total)
      continue
    }

    // Invert: tmdbId → canonicalDirName
    const tmdbToDir = new Map<number, string>()
    for (const [dirName, tmdbId] of Object.entries(plexMap)) {
      tmdbToDir.set(tmdbId, dirName)
    }

    // Group rows by tmdbId
    const groups = new Map<number, typeof rows>()
    for (const row of rows) {
      const group = groups.get(row.tmdbId) ?? []
      group.push(row)
      groups.set(row.tmdbId, group)
    }

    let folderChanged = false

    // MERGE PASS — groups with 2+ rows for the same tmdbId
    const sortedTmdbIds = [...groups.keys()].sort((a, b) => a - b)
    for (const tmdbId of sortedTmdbIds) {
      const group = groups.get(tmdbId)!
      if (group.length < 2) continue

      const canonicalDirName = tmdbToDir.get(tmdbId)
      if (!canonicalDirName) {
        skipped += group.length - 1  // all stale dirs would be skipped
        logger.info({ msg: "normalize_skipped_not_in_plex", folderId: folder.id, tmdbId })
        continue
      }

      const canonicalPath = join(folder.path, canonicalDirName)
      if (!existsSync(canonicalPath)) {
        mkdirSync(canonicalPath, { recursive: true })
        db.insert(posterMatches)
          .values({
            folderId: folder.id,
            title: canonicalDirName,
            tmdbId,
            mediaType: group[0]!.mediaType,
            matchSource: "plex",
            matchedAt: Date.now(),
          })
          .onConflictDoNothing()
          .run()
      }

      const staleDirs = group.map((r) => r.title).filter((t) => t !== canonicalDirName)
      for (const staleDir of staleDirs) {
        try {
          const canonicalHasPoster = POSTER_FILENAMES.some((f) =>
            existsSync(join(canonicalPath, f))
          )
          const stalePosterFilename = POSTER_FILENAMES.find((f) =>
            existsSync(join(folder.path, staleDir, f))
          )
          const staleHasPoster = !!stalePosterFilename

          if (canonicalHasPoster && staleHasPoster) {
            conflicts++
            logger.info({
              msg: "normalize_conflict",
              folderId: folder.id,
              tmdbId,
              canonical: canonicalDirName,
              stale: staleDir,
            })
            continue
          }

          if (staleHasPoster && stalePosterFilename) {
            copyFileSync(
              join(folder.path, staleDir, stalePosterFilename),
              join(canonicalPath, stalePosterFilename)
            )
            unlinkSync(join(folder.path, staleDir, stalePosterFilename))
          }

          const remaining = readdirSync(join(folder.path, staleDir))
          if (remaining.length > 0) {
            logger.info({ msg: "normalize_stale_not_empty", folderId: folder.id, tmdbId, staleDir, canonical: canonicalDirName })
            continue
          }

          // @ts-expect-error — recursive option removed from @types/node v25 but still works at runtime
          rmdirSync(join(folder.path, staleDir), { recursive: true })
          db.delete(posterMatches)
            .where(
              and(
                eq(posterMatches.folderId, folder.id),
                eq(posterMatches.title, staleDir)
              )
            )
            .run()
          merged++
          folderChanged = true
        } catch (err) {
          logger.error({
            msg: "normalize_disk_error",
            folderId: folder.id,
            tmdbId,
            staleDir,
            canonical: canonicalDirName,
            err: err instanceof Error ? err.message : String(err),
          })
          skipped++
        }
      }
    }

    // RENAME PASS — single-entry groups where dir name !== canonical
    for (const tmdbId of sortedTmdbIds) {
      const group = groups.get(tmdbId)!
      if (group.length !== 1) continue

      const row = group[0]!
      const canonicalDirName = tmdbToDir.get(tmdbId)
      if (!canonicalDirName || row.title === canonicalDirName) continue

      const currentPath = join(folder.path, row.title)
      const canonicalPath = join(folder.path, canonicalDirName)

      if (existsSync(canonicalPath)) {
        logger.info({
          msg: "normalize_rename_blocked",
          folderId: folder.id,
          tmdbId,
          current: row.title,
          canonical: canonicalDirName,
        })
        continue
      }

      try {
        renameSync(currentPath, canonicalPath)
        db.delete(posterMatches)
          .where(
            and(
              eq(posterMatches.folderId, folder.id),
              eq(posterMatches.title, row.title)
            )
          )
          .run()
        db.insert(posterMatches)
          .values({
            folderId: folder.id,
            title: canonicalDirName,
            tmdbId: row.tmdbId,
            mediaType: row.mediaType,
            matchSource: "plex",
            matchedAt: Date.now(),
          })
          .onConflictDoNothing()
          .run()
        renamed++
        folderChanged = true
        logger.info({
          msg: "normalize_renamed",
          folderId: folder.id,
          tmdbId,
          from: row.title,
          to: canonicalDirName,
        })
      } catch (err) {
        logger.error({
          msg: "normalize_rename_error",
          folderId: folder.id,
          tmdbId,
          dir: row.title,
          err: err instanceof Error ? err.message : String(err),
        })
        skipped++
      }
    }

    if (folderChanged) refreshFolderStats(folder.id)
    onProgress?.(++current, total)
  }

  return { renamed, merged, skipped, conflicts }
}
