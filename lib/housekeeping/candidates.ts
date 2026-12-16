// lib/housekeeping/candidates.ts — asset folders nothing uses. A faithful port of
// Assetory's find_candidates (src/assetmon/cleanup.py).
//
// - misplaced   posters in a folder Kometa does not read, while the folder it does
//               read is empty or missing. Titles: an empty folder named after Plex's
//               media folder next to a same-title sibling holding the posters.
//               Collections: the poster sits under a look-alike of the folder Kometa
//               reads ("Mission: Impossible" vs "Mission Impossible"). Merging moves
//               the posters into the folder Kometa reads.
// - duplicate   a folder with images that is the same title as the folder Plex uses,
//               spelled differently ("FROM (2022)" next to "From (2022)").
// - empty       a folder with nothing in it that no Plex title uses. Empty folders
//               named after a Plex title are placeholders (like Kometa's
//               create_asset_folders makes) and are kept, unless they only look like
//               the folder Plex uses, which holds the posters.
// - not-in-plex a folder with images no Plex title or collection matches, with a year
// - unmatched   the same without a year: often Kometa collection art
import { readdirSync, statSync } from "fs"
import { join } from "path"
import { baseTitle, compact, IMAGE_RE, looseName, nfc, YEAR_RE } from "./names"

export type Reason = "misplaced" | "duplicate" | "empty" | "not-in-plex" | "unmatched"

export type Candidate = {
  /** Asset library dir name (basename of the asset folder path), e.g. "Movies". */
  lib: string
  folder: string
  reason: Reason
  files: number
  bytes: number
  /** The folder (in this lib) whose poster represents the row, if any. */
  posterFolder: string | null
  detail: string
  /** misplaced only: the sibling whose posters move into `folder`. */
  mergeFrom?: string
}

function entries(path: string): string[] {
  try {
    return readdirSync(path)
  } catch {
    return []
  }
}

function isEmpty(path: string): boolean | null {
  try {
    return readdirSync(path).length === 0
  } catch {
    return null
  }
}

/** files, bytes and image names directly inside a folder. */
export function folderStats(path: string): { files: number; bytes: number; images: string[] } {
  let files = 0, bytes = 0
  const images: string[] = []
  for (const name of entries(path)) {
    try {
      const st = statSync(join(path, name))
      if (!st.isFile()) continue
      files++
      bytes += st.size
      if (IMAGE_RE.test(name)) images.push(name)
    } catch { /* vanished */ }
  }
  return { files, bytes, images: images.sort() }
}

const byName = (a: string, b: string) => a.toLowerCase().localeCompare(b.toLowerCase())

export function findCandidates(
  libPath: string,
  libName: string,
  used: Set<string>,
  plexNames: Set<string>,
  collFolders: Map<string, string> = new Map(),
): Candidate[] {
  const out: Candidate[] = []
  let folders: string[]
  try {
    folders = readdirSync(libPath, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("."))
      .map((d) => d.name)
      .sort(byName)
  } catch {
    return out
  }
  const path = (f: string) => join(libPath, f)

  const populated = new Map<string, string>()      // baseTitle -> populated folder
  const populatedSame = new Map<string, string>()  // compact (year kept) -> populated folder
  for (const f of folders) {
    if (isEmpty(path(f)) === false) {
      if (!populated.has(baseTitle(f))) populated.set(baseTitle(f), f)
      if (!populatedSame.has(compact(f))) populatedSame.set(compact(f), f)
    }
  }
  const plexSame = new Map<string, string>()
  for (const f of folders) if (plexNames.has(nfc(f))) plexSame.set(compact(f), f)

  // Empty Plex-named folders whose posters sit in a sibling: merge.
  const merges = new Map<string, string>()
  for (const f of folders) {
    const name = nfc(f)
    const twin = populated.get(baseTitle(f))
    if (plexNames.has(name) && twin && twin !== f && !plexNames.has(nfc(twin)) && !collFolders.has(nfc(twin))) {
      if (isEmpty(path(f)) === true) merges.set(name, nfc(twin))
    }
  }

  // Collections: posters under a look-alike name of the folder Kometa reads.
  const collMerges: Candidate[] = []
  const namesHere = new Map(folders.map((f) => [nfc(f), f] as const))
  for (const [kfolder, title] of [...collFolders.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const kpath = namesHere.get(kfolder)
    if (kpath !== undefined) {
      const empty = isEmpty(path(kpath))
      if (empty === null || empty === false) continue  // Kometa's folder already has the art
    }
    for (const [name, f] of namesHere) {
      if (name !== kfolder && looseName(name) === looseName(kfolder) && !plexNames.has(name) && !collFolders.has(name)) {
        const { files, bytes, images } = folderStats(path(f))
        if (images.length === 0) continue
        collMerges.push({
          lib: libName, folder: kfolder, reason: "misplaced", mergeFrom: name, files, bytes, posterFolder: name,
          detail: `Kometa reads “${kfolder}” for the collection “${title}”; its poster is in “${name}”`,
        })
        break
      }
    }
  }
  out.push(...collMerges)
  const mergedFrom = new Set([...merges.values(), ...collMerges.map((m) => m.mergeFrom!)])
  const handled = new Set(collMerges.map((m) => m.folder))

  for (const f of folders) {
    const name = nfc(f)
    const empty = isEmpty(path(f))
    if (empty === null) continue
    const item: Candidate = { lib: libName, folder: name, reason: "empty", files: 0, bytes: 0, posterFolder: null, detail: "" }
    const src = merges.get(name)
    if (src) {
      const { files, bytes } = folderStats(path(src))
      out.push({ ...item, reason: "misplaced", mergeFrom: src, files, bytes, posterFolder: src,
        detail: `Plex uses this folder; its posters are in “${src}”` })
      continue
    }
    if (mergedFrom.has(name) || handled.has(name)) continue
    if (empty && (plexNames.has(name) || used.has(name))) {
      // A look-alike of the folder Plex really uses, which already holds the posters
      // ("Howl's Moving Castle (2004)" next to "Howls Moving Castle (2004)"): a leftover.
      const same = populatedSame.get(compact(name))
      if (!(same && same !== f && !plexNames.has(name) && !collFolders.has(name) && plexNames.has(nfc(same)))) {
        continue  // a placeholder for a Plex title, as Kometa makes them
      }
      out.push({ ...item, detail: `duplicate of ${same}, the folder Plex uses` })
      continue
    }
    if (empty) {
      const twin = populated.get(baseTitle(name))
      out.push({ ...item, detail: twin && twin !== f ? `duplicate of ${twin}` : "" })
      continue
    }
    let same = populatedSame.get(compact(name))
    if ((same === undefined || same === f) && plexSame.has(compact(name))) same = plexSame.get(compact(name))
    if (same && same !== f && plexNames.has(nfc(same)) && !plexNames.has(name) && !collFolders.has(name)) {
      const { files, bytes, images } = folderStats(path(f))
      if (images.length > 0) {
        out.push({ ...item, reason: "duplicate", files, bytes, posterFolder: name,
          detail: `same title as ${same}, the folder Plex uses` })
        continue
      }
    }
    if (used.has(name)) continue
    const { files, bytes, images } = folderStats(path(f))
    if (images.length === 0) continue  // no posters in it: leave non-image content alone
    out.push({
      ...item, files, bytes, posterFolder: name,
      ...(YEAR_RE.test(name)
        ? { reason: "not-in-plex" as const, detail: "no Plex title matches it" }
        : { reason: "unmatched" as const, detail: "may be Kometa collection art" }),
    })
  }
  return out
}
