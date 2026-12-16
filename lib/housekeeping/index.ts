// lib/housekeeping/index.ts — server-only. Housekeeping across the registered asset
// folders: what nothing uses (review + trash), and creating missing folders.
import { mkdirSync } from "fs"
import { basename, join } from "path"
import { db, getSettings } from "@/lib/db"
import { assetFolders, parsePlexKeys, type AssetFolder } from "@/lib/schema"
import { logger } from "@/lib/logger"
import { findCandidates, type Candidate } from "./candidates"
import { collectionFolders, missingFolders, plexFolderNames, scanLibrary, usedFolders, type MissingFolder } from "./match"
import { fetchPlexData, type FolderPlexData } from "./plex-titles"

export type { Candidate, Reason } from "./candidates"

const CACHE_MS = 5 * 60_000
const g = global as typeof globalThis & { _posteramaHkPlex?: Map<string, { at: number; data: FolderPlexData }> }
g._posteramaHkPlex ??= new Map()
const plexCache = g._posteramaHkPlex

/** Folders Housekeeping looks at: title folders with Plex libraries assigned. */
export function housekeepingFolders(): AssetFolder[] {
  return db.select().from(assetFolders).all()
    .filter((f) => f.type !== "collection" && parsePlexKeys(f.plexLibraryKeys).length > 0)
}

/** Library dir name (basename of the folder path, as the trash layout uses) -> path. */
export function libPaths(): Map<string, string> {
  return new Map(housekeepingFolders().map((f) => [basename(f.path), f.path] as const))
}

async function plexDataFor(folder: AssetFolder, fresh: boolean): Promise<FolderPlexData> {
  const hit = plexCache.get(folder.id)
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.data
  const settings = getSettings()
  if (!settings?.plexUrl || !settings.plexToken) throw new Error("Plex is not set up in Settings")
  const data = await fetchPlexData(settings.plexUrl, settings.plexToken, parsePlexKeys(folder.plexLibraryKeys),
    folder.type === "movie" ? "movie" : "tv")
  // An empty answer would make every folder look unused: never trust it.
  if (data.titles.length === 0) throw new Error("Plex returned no titles for this folder's libraries")
  plexCache.set(folder.id, { at: Date.now(), data })
  return data
}

export type FolderCandidate = Candidate & { folderId: string }
export type CandidatesResult = {
  items: FolderCandidate[]
  folders: { id: string; label: string; lib: string }[]
  errors: { folderId: string; label: string; error: string }[]
}

/** Candidates for every housekeeping folder, or one. A folder whose Plex data fails is skipped. */
export async function listCandidates(opts: { folderId?: string; fresh?: boolean } = {}): Promise<CandidatesResult> {
  const result: CandidatesResult = { items: [], folders: [], errors: [] }
  for (const folder of housekeepingFolders()) {
    if (opts.folderId && folder.id !== opts.folderId) continue
    const lib = basename(folder.path)
    result.folders.push({ id: folder.id, label: folder.label, lib })
    try {
      const { titles, collections } = await plexDataFor(folder, !!opts.fresh)
      const index = scanLibrary(folder.path)
      const items = findCandidates(folder.path, lib, usedFolders(index, titles, collections),
        plexFolderNames(titles), collectionFolders(collections))
      result.items.push(...items.map((c) => ({ ...c, folderId: folder.id })))
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      logger.warn({ msg: "housekeeping_folder_failed", folderId: folder.id, err: error })
      result.errors.push({ folderId: folder.id, label: folder.label, error })
    }
  }
  return result
}

/** Fresh candidates, the only ones a trash or merge request may touch. */
export async function currentCandidates(): Promise<Candidate[]> {
  return (await listCandidates({ fresh: false })).items
}

/** Folders a Plex title or collection would read that don't exist yet. */
export async function missingFor(folder: AssetFolder, fresh = true): Promise<MissingFolder[]> {
  const { titles, collections } = await plexDataFor(folder, fresh)
  return missingFolders(scanLibrary(folder.path), titles, collections)
}

/** Creates the missing folders of one asset folder. Returns "lib/folder" strings. */
export async function createMissingFolders(folder: AssetFolder): Promise<{ created: string[]; skipped: number }> {
  const missing = await missingFor(folder)
  const created: string[] = []
  let skipped = 0
  for (const m of missing) {
    try {
      mkdirSync(join(folder.path, m.folder))
      created.push(`${basename(folder.path)}/${m.folder}`)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") skipped++
      else throw err
    }
  }
  return { created, skipped }
}
