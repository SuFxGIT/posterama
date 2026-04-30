// lib/normalize.ts — server-only module — never import in Client Components.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
} from "fs"
import { TRASH_DIR } from "@/lib/constants"
import { nanoid } from "nanoid"
import { join, extname, basename } from "path"
import { and, eq } from "drizzle-orm"
import { db, getSettings } from "@/lib/db"
import { assetFolders, posterMatches, plexCollections, parsePlexKeys } from "@/lib/schema"
import { fetchPlexTmdbMap, fetchPlexCollections } from "@/lib/plex"
import { sanitizeDirName } from "@/lib/plex-collection-sync"
import { refreshFolderStats } from "@/lib/folder-stats"
import { thumbCachePath } from "@/lib/thumbnails"
import { logger } from "@/lib/logger"
import { refreshCardData } from "@/lib/media-refresh"
import { DIR_YEAR_RE } from "@/lib/utils"

// ---------------------------------------------------------------------------
// Pure helpers for normalize safety guards
// ---------------------------------------------------------------------------

const STOP_WORDS = new Set(["a", "an", "the"])

/** Exported for testing only — prefixed to discourage external use. */
export function _normalizeTitle(dirName: string): string {
  const words = dirName
    .replace(DIR_YEAR_RE, "")   // remove (YEAR)
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 0)
  const filtered = words.filter((w) => !STOP_WORDS.has(w))
  return (filtered.length > 0 ? filtered : words)
    .join("")
    .replace(/[^a-z]/g, "")     // keep only [a-z]
}

/** Exported for testing only. Standard Jaro-Winkler similarity [0,1]. */
export function _jaroWinkler(s1: string, s2: string): number {
  if (s1 === s2) return 1
  if (s1.length === 0 || s2.length === 0) return 0

  const matchDist = Math.floor(Math.max(s1.length, s2.length) / 2) - 1
  const s1Matches = new Array<boolean>(s1.length).fill(false)
  const s2Matches = new Array<boolean>(s2.length).fill(false)

  let matches = 0
  let transpositions = 0

  for (let i = 0; i < s1.length; i++) {
    const start = Math.max(0, i - matchDist)
    const end = Math.min(i + matchDist + 1, s2.length)
    for (let j = start; j < end; j++) {
      if (s2Matches[j] || s1[i] !== s2[j]) continue
      s1Matches[i] = true
      s2Matches[j] = true
      matches++
      break
    }
  }

  if (matches === 0) return 0

  let k = 0
  for (let i = 0; i < s1.length; i++) {
    if (!s1Matches[i]) continue
    while (!s2Matches[k]) k++
    if (s1[i] !== s2[k]) transpositions++
    k++
  }

  const jaro =
    (matches / s1.length + matches / s2.length + (matches - transpositions / 2) / matches) / 3

  // Prefix bonus: up to 4 chars, scaling factor p=0.1
  let prefix = 0
  for (let i = 0; i < Math.min(4, s1.length, s2.length); i++) {
    if (s1[i] === s2[i]) prefix++
    else break
  }

  return jaro + prefix * 0.1 * (1 - jaro)
}

function extractYear(dirName: string): number | null {
  const m = DIR_YEAR_RE.exec(dirName)
  return m ? parseInt(m[1]!, 10) : null
}

/** Exported for testing only. Returns true if the rename/merge is safe to proceed. */
export function _isSafeToNormalize(
  currentDirName: string,
  canonicalDirName: string,
  tmdbId: number,
  plexMap: Record<string, number>,
  folderId: string
): boolean {
  // Guard 1: direct Plex confirmation
  const plexTmdbId = plexMap[currentDirName]
  if (plexTmdbId !== undefined) {
    if (plexTmdbId === tmdbId) return true  // Plex confirms — proceed
    logger.warn({
      msg: "normalize_tmdb_mismatch",
      detail: `Plex tmdbId mismatch: ${plexTmdbId} vs DB ${tmdbId}`,
      folderId,
      dirName: currentDirName,
      canonicalDirName,
      dbTmdbId: tmdbId,
      plexTmdbId,
    })
    return false
  }

  // Guard 2: title + year similarity (plexMap had no entry for this dir name)
  const currentYear = extractYear(currentDirName)
  const canonicalYear = extractYear(canonicalDirName)

  if (currentYear !== null && canonicalYear !== null && currentYear !== canonicalYear) {
    logger.warn({
      msg: "normalize_year_mismatch",
      detail: `Year mismatch: ${currentYear} vs ${canonicalYear}`,
      folderId,
      currentDir: currentDirName,
      canonicalDir: canonicalDirName,
      currentYear,
      canonicalYear,
    })
    return false
  }

  const normCurrent = _normalizeTitle(currentDirName)
  const normCanonical = _normalizeTitle(canonicalDirName)

  if (normCurrent.length === 0 || normCanonical.length === 0) {
    logger.warn({
      msg: "normalize_empty_after_normalization",
      detail: `Title normalizes to empty string — skipped`,
      folderId,
      currentDir: currentDirName,
      canonicalDir: canonicalDirName,
    })
    return false
  }

  const score = _jaroWinkler(normCurrent, normCanonical)
  if (score < 0.8) {
    logger.warn({
      msg: "normalize_title_mismatch",
      detail: `Title too different — similarity ${score.toFixed(2)}`,
      folderId,
      currentDir: currentDirName,
      canonicalDir: canonicalDirName,
      score,
    })
    return false
  }

  return true
}

const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"])

/** Exported for testing only — prefixed to discourage external use. */
export function _partitionDirFiles(dirPath: string): {
  imageStems: Map<string, string>   // stem → filename  (e.g. "poster" → "poster.jpg")
  otherFiles: Set<string>           // full filename    (e.g. "meta.json")
} {
  const imageStems = new Map<string, string>()
  const otherFiles = new Set<string>()
  const entries = readdirSync(dirPath, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const ext = extname(entry.name).toLowerCase()
    if (IMAGE_EXTENSIONS.has(ext)) {
      imageStems.set(basename(entry.name, ext), entry.name)
    } else {
      otherFiles.add(entry.name)
    }
  }
  return { imageStems, otherFiles }
}

// ---------------------------------------------------------------------------

/**
 * Moves all files from srcPath into dstPath.
 * Files that conflict (same image stem or same non-image filename already in dstPath) are
 * moved to trashDestDir instead. Returns whether any conflicts occurred.
 */
function moveFilesIntoDir(
  srcPath: string,
  dstPath: string,
  trashDestDir: string
): { hadConflict: boolean } {
  const srcFiles = _partitionDirFiles(srcPath)
  const dstFiles = _partitionDirFiles(dstPath)
  let hadConflict = false
  for (const filename of [...srcFiles.imageStems.values(), ...srcFiles.otherFiles]) {
    const isConflict =
      (srcFiles.imageStems.has(basename(filename, extname(filename))) &&
        dstFiles.imageStems.has(basename(filename, extname(filename)))) ||
      (srcFiles.otherFiles.has(filename) && dstFiles.otherFiles.has(filename))
    if (isConflict) {
      if (!hadConflict) mkdirSync(trashDestDir, { recursive: true })
      copyFileSync(join(srcPath, filename), join(trashDestDir, filename))
      unlinkSync(join(srcPath, filename))
      hadConflict = true
    } else {
      copyFileSync(join(srcPath, filename), join(dstPath, filename))
      unlinkSync(join(srcPath, filename))
    }
  }
  return { hadConflict }
}

// ---------------------------------------------------------------------------

export type NormalizeResult = {
  renamed: number            // single dirs renamed to match Plex canonical name
  merged: number             // stale dirs successfully merged into canonical
  skipped: number            // dirs/groups skipped due to errors
  conflicts: number          // stale dirs that had at least one conflict (files moved to trash; dir still merged)
  pruned: number             // orphaned DB rows deleted (dir no longer on disk)
  collectionRenamed: number  // single collection dirs renamed to Plex canonical
  collectionMerged: number   // stale collection dirs merged into canonical
}

export async function normalizeFolders(
  signal?: AbortSignal,
  onProgress?: (current: number, total: number) => void
): Promise<NormalizeResult> {
  const runId = nanoid()
  const folders = db.select().from(assetFolders).all()
  const total = folders.length
  let current = 0
  onProgress?.(0, total)

  let renamed = 0
  let merged = 0
  let skipped = 0
  let conflicts = 0
  let pruned = 0
  let collectionRenamed = 0
  let collectionMerged = 0

  logger.info({ msg: "normalize_started", runId, folders: total })
  const t0 = Date.now()

  for (const folder of folders) {
    signal?.throwIfAborted()
    const settings = getSettings()
    const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
    if (!settings?.plexUrl || !settings.plexToken || libraryKeys.length === 0) {
      logger.info({ msg: "normalize_skipped_no_plex", detail: `No Plex credentials or library keys configured`, folderId: folder.id })
      onProgress?.(++current, total)
      continue
    }

    const baseUrl = settings.plexUrl.replace(/\/+$/, "")
    let folderChanged = false
    const refreshTitles = new Set<string>()

    if (folder.type !== "collection") {
      const rows = db
        .select()
        .from(posterMatches)
        .where(eq(posterMatches.folderId, folder.id))
        .all()

      const folderType = folder.type

      let plexMap: Record<string, number>
      try {
        plexMap = await fetchPlexTmdbMap(baseUrl, settings.plexToken, libraryKeys, folderType)
      } catch (err) {
        logger.error({
          msg: "normalize_plex_map_failed",
          detail: `Failed to fetch Plex tmdbId map`,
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

      // MERGE PASS — groups with 2+ rows for the same tmdbId
      const sortedTmdbIds = [...groups.keys()].sort((a, b) => a - b)
      for (const tmdbId of sortedTmdbIds) {
        const group = groups.get(tmdbId)!
        if (group.length < 2) continue

        const canonicalDirName = tmdbToDir.get(tmdbId)
        if (!canonicalDirName) {
          skipped += group.length - 1  // all stale dirs would be skipped
          logger.info({ msg: "normalize_skipped_not_in_plex", detail: `tmdbId not found in Plex library`, folderId: folder.id, tmdbId, dirs: group.map((r) => r.title) })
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

        const allManual = group.every((r) => r.matchSource === "manual")
        const staleDirs = group.map((r) => r.title).filter((t) => t !== canonicalDirName)
        for (const staleDir of staleDirs) {
          try {
            const stalePath = join(folder.path, staleDir)
            if (!existsSync(stalePath)) {
              const staleMatchSource = group.find((r) => r.title === staleDir)!.matchSource
              if (staleMatchSource === "manual") { skipped++; continue }
              db.delete(posterMatches)
                .where(and(
                  eq(posterMatches.folderId, folder.id),
                  eq(posterMatches.title, staleDir)
                ))
                .run()
              logger.info({ msg: "normalize_orphan_pruned", detail: `Directory no longer on disk — DB entry removed`, folderId: folder.id, tmdbId, dir: staleDir })
              pruned++
              continue
            }
            if (!allManual && !_isSafeToNormalize(staleDir, canonicalDirName, tmdbId, plexMap, folder.id)) { skipped++; continue }
            const trashDestDir = join(TRASH_DIR, folder.id, `${staleDir}-${runId}`)
            const { hadConflict } = moveFilesIntoDir(stalePath, canonicalPath, trashDestDir)

            if (hadConflict) {
              conflicts++
              logger.warn({
                msg: "normalize_conflict",
                detail: `Conflicting files quarantined to trash, stale dir merged`,
                folderId: folder.id,
                tmdbId,
                canonical: canonicalDirName,
                stale: staleDir,
                trash: trashDestDir,
              })
            }

            const remaining = readdirSync(join(folder.path, staleDir))
            if (remaining.length > 0) {
              logger.info({ msg: "normalize_stale_not_empty", detail: `Non-file entries remain — directory kept on disk`, folderId: folder.id, tmdbId, staleDir, canonical: canonicalDirName })
              continue
            }

            rmSync(join(folder.path, staleDir), { recursive: true })
            const staleThumb = thumbCachePath(folder.id, staleDir)
            if (existsSync(staleThumb)) unlinkSync(staleThumb)
            const canonicalThumb = thumbCachePath(folder.id, canonicalDirName)
            if (existsSync(canonicalThumb)) unlinkSync(canonicalThumb)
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
            refreshTitles.add(canonicalDirName)
          } catch (err) {
            logger.error({
              msg: "normalize_disk_error",
              detail: `Disk error during merge`,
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
            detail: `Canonical dir already exists on disk — rename blocked`,
            folderId: folder.id,
            tmdbId,
            current: row.title,
            canonical: canonicalDirName,
          })
          continue
        }

        try {
          if (!existsSync(currentPath)) {
            if (row.matchSource === "manual") { skipped++; continue }
            db.delete(posterMatches)
              .where(and(
                eq(posterMatches.folderId, folder.id),
                eq(posterMatches.title, row.title)
              ))
              .run()
            logger.info({ msg: "normalize_orphan_pruned", detail: `Directory no longer on disk — DB entry removed`, folderId: folder.id, tmdbId, dir: row.title })
            pruned++
            continue
          }
          if (row.matchSource !== "manual" && !_isSafeToNormalize(row.title, canonicalDirName, tmdbId, plexMap, folder.id)) continue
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
          refreshTitles.add(canonicalDirName)
          logger.info({
            msg: "normalize_renamed",
            detail: `Renamed successfully`,
            folderId: folder.id,
            tmdbId,
            from: row.title,
            to: canonicalDirName,
          })
        } catch (err) {
          logger.error({
            msg: "normalize_rename_error",
            detail: `Rename failed`,
            folderId: folder.id,
            tmdbId,
            dir: row.title,
            err: err instanceof Error ? err.message : String(err),
          })
          skipped++
        }
      }
    }

    // COLLECTION PASS — normalize plexCollections rows using plexRatingKey as identity anchor
    {
      let collectionPlexMap: Map<string, string>
      try {
        const allCollections: Array<{ title: string; ratingKey: string }> = []
        for (const key of libraryKeys) {
          const items = await fetchPlexCollections(baseUrl, settings.plexToken, key)
          for (const item of items) allCollections.push(item)
        }
        collectionPlexMap = new Map(allCollections.map((c) => [c.ratingKey, sanitizeDirName(c.title)]))
      } catch (err) {
        logger.error({
          msg: "normalize_collection_plex_map_failed",
          detail: "Failed to fetch Plex collections — skipping collection pass for folder",
          folderId: folder.id,
          err: err instanceof Error ? err.message : String(err),
        })
        if (folderChanged) refreshFolderStats(folder.id)
        onProgress?.(++current, total)
        continue
      }

      const collectionRows = db
        .select()
        .from(plexCollections)
        .where(eq(plexCollections.folderId, folder.id))
        .all()

      const collectionGroups = new Map<string, typeof collectionRows>()
      for (const row of collectionRows) {
        if (!row.plexRatingKey) continue
        const group = collectionGroups.get(row.plexRatingKey) ?? []
        group.push(row)
        collectionGroups.set(row.plexRatingKey, group)
      }

      for (const [ratingKey, group] of collectionGroups) {
        signal?.throwIfAborted()

        const canonicalTitle = collectionPlexMap.get(ratingKey)
        if (!canonicalTitle) {
          skipped += group.length
          logger.warn({
            msg: "normalize_collection_skipped_not_in_plex",
            detail: "plexRatingKey not found in Plex — collection may have been deleted",
            folderId: folder.id,
            plexRatingKey: ratingKey,
            dirs: group.map((r) => r.title),
          })
          continue
        }

        const canonicalPath = join(folder.path, canonicalTitle)

        if (group.length === 1) {
          const row = group[0]!
          const currentPath = join(folder.path, row.title)

          if (!existsSync(currentPath)) {
            db.delete(plexCollections)
              .where(eq(plexCollections.id, row.id))
              .run()
            logger.info({
              msg: "normalize_collection_orphan_pruned",
              detail: "Collection directory no longer on disk — DB entry removed",
              folderId: folder.id,
              plexRatingKey: ratingKey,
              dir: row.title,
            })
            continue
          }

          if (row.title === canonicalTitle) continue  // already correct

          try {
            if (!existsSync(canonicalPath)) {
              renameSync(currentPath, canonicalPath)
              db.update(plexCollections)
                .set({ title: canonicalTitle })
                .where(eq(plexCollections.id, row.id))
                .run()
              collectionRenamed++
              folderChanged = true
              refreshTitles.add(canonicalTitle)
              logger.info({
                msg: "normalize_collection_renamed",
                detail: "Collection renamed to match Plex canonical name",
                folderId: folder.id,
                from: row.title,
                to: canonicalTitle,
              })
            } else {
              const trashDestDir = join(TRASH_DIR, folder.id, `${row.title}-${runId}`)
              const { hadConflict } = moveFilesIntoDir(currentPath, canonicalPath, trashDestDir)
              if (hadConflict) {
                conflicts++
                logger.warn({
                  msg: "normalize_collection_conflict",
                  detail: "Conflicting files quarantined to trash during collection merge",
                  folderId: folder.id,
                  canonical: canonicalTitle,
                  stale: row.title,
                  trash: trashDestDir,
                })
              }
              const remaining = readdirSync(currentPath)
              if (remaining.length === 0) {
                rmSync(currentPath, { recursive: true })
                const staleThumb = thumbCachePath(folder.id, row.title)
                if (existsSync(staleThumb)) unlinkSync(staleThumb)
                const canonicalThumb = thumbCachePath(folder.id, canonicalTitle)
                if (existsSync(canonicalThumb)) unlinkSync(canonicalThumb)
                db.update(plexCollections)
                  .set({ title: canonicalTitle })
                  .where(eq(plexCollections.id, row.id))
                  .run()
                collectionMerged++
                folderChanged = true
                refreshTitles.add(canonicalTitle)
                logger.info({
                  msg: "normalize_collection_merged",
                  detail: "Stale collection merged into canonical",
                  folderId: folder.id,
                  canonical: canonicalTitle,
                  stale: row.title,
                })
              } else {
                logger.info({
                  msg: "normalize_collection_stale_not_empty",
                  detail: "Non-file entries remain — directory kept on disk",
                  folderId: folder.id,
                  plexRatingKey: ratingKey,
                  dir: row.title,
                })
              }
            }
          } catch (err) {
            logger.error({
              msg: "normalize_collection_disk_error",
              detail: "Disk error during collection normalize",
              folderId: folder.id,
              dir: row.title,
              err: err instanceof Error ? err.message : String(err),
            })
            skipped++
          }
        } else {
          const canonicalRow = group.find((r) => r.title === canonicalTitle)
          if (!canonicalRow) {
            db.insert(plexCollections)
              .values({ id: nanoid(), folderId: folder.id, title: canonicalTitle, plexRatingKey: ratingKey, matchedAt: Date.now() })
              .onConflictDoNothing()
              .run()
          }
          if (!existsSync(canonicalPath)) {
            mkdirSync(canonicalPath, { recursive: true })
          }

          const staleDirs = group.filter((r) => r.title !== canonicalTitle)
          for (const staleRow of staleDirs) {
            try {
              const stalePath = join(folder.path, staleRow.title)
              if (!existsSync(stalePath)) {
                db.delete(plexCollections)
                  .where(eq(plexCollections.id, staleRow.id))
                  .run()
                logger.info({
                  msg: "normalize_collection_orphan_pruned",
                  detail: "Collection directory no longer on disk — DB entry removed",
                  folderId: folder.id,
                  plexRatingKey: ratingKey,
                  dir: staleRow.title,
                })
                continue
              }

              const trashDestDir = join(TRASH_DIR, folder.id, `${staleRow.title}-${runId}`)
              const { hadConflict } = moveFilesIntoDir(stalePath, canonicalPath, trashDestDir)
              if (hadConflict) {
                conflicts++
                logger.warn({
                  msg: "normalize_collection_conflict",
                  detail: "Conflicting files quarantined to trash during collection merge",
                  folderId: folder.id,
                  canonical: canonicalTitle,
                  stale: staleRow.title,
                  trash: trashDestDir,
                })
              }

              const remaining = readdirSync(stalePath)
              if (remaining.length > 0) {
                logger.info({
                  msg: "normalize_collection_stale_not_empty",
                  detail: "Non-file entries remain — directory kept on disk",
                  folderId: folder.id,
                  plexRatingKey: ratingKey,
                  dir: staleRow.title,
                })
                continue
              }

              rmSync(stalePath, { recursive: true })
              const staleThumb = thumbCachePath(folder.id, staleRow.title)
              if (existsSync(staleThumb)) unlinkSync(staleThumb)
              const canonicalThumb = thumbCachePath(folder.id, canonicalTitle)
              if (existsSync(canonicalThumb)) unlinkSync(canonicalThumb)
              db.delete(plexCollections)
                .where(eq(plexCollections.id, staleRow.id))
                .run()
              collectionMerged++
              folderChanged = true
              refreshTitles.add(canonicalTitle)
              logger.info({
                msg: "normalize_collection_merged",
                detail: "Stale collection merged into canonical",
                folderId: folder.id,
                canonical: canonicalTitle,
                stale: staleRow.title,
              })
            } catch (err) {
              logger.error({
                msg: "normalize_collection_disk_error",
                detail: "Disk error during collection normalize",
                folderId: folder.id,
                dir: staleRow.title,
                err: err instanceof Error ? err.message : String(err),
              })
              skipped++
            }
          }
        }
      }
    }

    if (folderChanged) refreshFolderStats(folder.id)
    for (const title of refreshTitles) {
      if (signal?.aborted) throw signal.reason
      try {
        await refreshCardData(folder.id, title)
      } catch (err) {
        logger.warn({
          msg: "normalize_refresh_failed",
          folderId: folder.id,
          title,
          err: err instanceof Error ? err.message : String(err),
        })
      }
    }
    onProgress?.(++current, total)
  }

  logger.info({ msg: "normalize_completed", runId, folders: total, renamed, merged, skipped, conflicts, pruned, collectionRenamed, collectionMerged, ms: Date.now() - t0 })
  return { renamed, merged, skipped, conflicts, pruned, collectionRenamed, collectionMerged }
}
