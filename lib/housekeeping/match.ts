// lib/housekeeping/match.ts — which asset folders a Plex title or collection uses,
// and which ones are missing. Ported from Assetory (assets.find_entry and
// state.used_folders / plex_folder_names / collection_folders / missing_folders).
import { readdirSync } from "fs"
import { join } from "path"
import { IMAGE_RE, isPlainName, kometaFolderName, looseName, nfc, sanitizeName } from "./names"

/** One folder in an asset library (e.g. one title folder in /assets/Movies). */
export type FolderEntry = {
  name: string
  /** Holds a poster or season image. */
  hasImages: boolean
}

/** name (NFC) -> entry, for one asset library. */
export type AssetIndex = Map<string, FolderEntry>

/** A Plex title: its media folder basenames (what Kometa reads), title and year. */
export type PlexTitle = { title: string; year: number | null; folders: string[] }

/** Reads the folders of one asset library. Hidden folders are skipped. */
export function scanLibrary(path: string): AssetIndex {
  const index: AssetIndex = new Map()
  let dirs
  try {
    dirs = readdirSync(path, { withFileTypes: true })
  } catch {
    return index
  }
  for (const d of dirs) {
    if (!d.isDirectory() || d.name.startsWith(".")) continue
    let hasImages = false
    try {
      hasImages = readdirSync(join(path, d.name)).some((f) => IMAGE_RE.test(f))
    } catch { /* unreadable: treat as no images */ }
    const name = nfc(d.name)
    index.set(name, { name, hasImages })
  }
  return index
}

type MatchMaps = { sanitized: Map<string, FolderEntry>; loose: Map<string, FolderEntry> }

/** Fallback lookups; like Assetory's dict comprehensions, the last folder wins a clash. */
export function buildMatchMaps(index: AssetIndex): MatchMaps {
  const sanitized = new Map<string, FolderEntry>()
  const loose = new Map<string, FolderEntry>()
  for (const [name, e] of index) {
    sanitized.set(sanitizeName(name), e)
    loose.set(looseName(name), e)
  }
  return { sanitized, loose }
}

/**
 * Best folder for an ordered list of candidate names. Tiers: exact -> sanitized ->
 * punctuation-insensitive; the first match with images wins, else the first match.
 */
export function findEntry(index: AssetIndex, maps: MatchMaps, candidates: string[]): FolderEntry | null {
  if (index.size === 0) return null
  let first: FolderEntry | null = null
  const lookups = [
    (c: string) => index.get(nfc(c)),
    (c: string) => maps.sanitized.get(sanitizeName(c)),
    (c: string) => maps.loose.get(looseName(c)),
  ]
  for (const lookup of lookups) {
    for (const cand of candidates) {
      if (!cand) continue
      const e = lookup(cand)
      if (!e) continue
      if (e.hasImages) return e
      first ??= e
    }
  }
  return first
}

/** Every folder name a title could use: its media folders, then "Title (Year)", then the title. */
export function titleCandidates(t: PlexTitle): string[] {
  const out = [...t.folders]
  if (t.year) out.push(`${t.title} (${t.year})`)
  out.push(t.title)
  return out
}

/** Folders some Plex title or collection matches (any candidate counts: Kometa may read any). */
export function usedFolders(index: AssetIndex, titles: PlexTitle[], collections: string[]): Set<string> {
  const maps = buildMatchMaps(index)
  const used = new Set<string>()
  for (const t of titles) {
    for (const cand of titleCandidates(t)) {
      const e = findEntry(index, maps, [cand])
      if (e) used.add(e.name)
    }
  }
  for (const c of collections) {
    const f = kometaFolderName(c)
    if (index.has(f)) used.add(f)
  }
  return used
}

/** Folders named exactly like a Plex media folder: the names Kometa looks for. */
export function plexFolderNames(titles: PlexTitle[]): Set<string> {
  const names = new Set<string>()
  for (const t of titles) for (const f of t.folders) names.add(nfc(f))
  return names
}

/** Kometa folder name -> collection title, for every Plex collection. */
export function collectionFolders(collections: string[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const c of collections) out.set(kometaFolderName(c), c)
  return out
}

export type MissingFolder = { folder: string; kind: "title" | "collection" }

/**
 * Plex titles and collections with no asset folder, named the way Kometa's
 * create_asset_folders names them: a title after its first media folder, a collection
 * after its Kometa folder name. A title that already matches a folder (even a
 * look-alike) gets none, so no empty twin appears next to a populated folder.
 */
export function missingFolders(index: AssetIndex, titles: PlexTitle[], collections: string[]): MissingFolder[] {
  const maps = buildMatchMaps(index)
  const seen = new Set<string>()
  const out: MissingFolder[] = []
  const add = (folder: string, kind: MissingFolder["kind"]) => {
    folder = nfc(folder).trim()
    if (!isPlainName(folder) || seen.has(folder) || index.has(folder)) return
    seen.add(folder)
    out.push({ folder, kind })
  }
  for (const t of titles) {
    if (findEntry(index, maps, titleCandidates(t))) continue
    add(t.folders[0] ?? "", "title")
  }
  for (const c of collections) add(kometaFolderName(c), "collection")
  return out.sort((a, b) =>
    a.kind === b.kind ? a.folder.toLowerCase().localeCompare(b.folder.toLowerCase()) : a.kind === "title" ? -1 : 1)
}
