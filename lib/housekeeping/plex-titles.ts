// lib/housekeeping/plex-titles.ts — server-only. What Plex has for one asset folder's
// libraries: every title with its media folder basenames, and every collection title.
import { basename } from "path"
import { fetchPlexCollections, plexBase, plexFetch } from "@/lib/plex"
import type { PlexTitle } from "./match"

type Md = {
  ratingKey?: string
  title?: string
  year?: number
  Media?: Array<{ Part?: Array<{ file?: string }> }>
  Location?: Array<{ path?: string }>
}

const PAGE = 200
const META_CHUNK = 100

async function plexGet(baseUrl: string, token: string, path: string, params: Record<string, string> = {}): Promise<Md[] & { total?: number }> {
  const url = new URL(`${baseUrl}${path}`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  const res = await plexFetch(url, {
    headers: { "X-Plex-Token": token, Accept: "application/json" },
    signal: AbortSignal.timeout(60_000),
  })
  if (!res.ok) throw new Error(`Plex returned HTTP ${res.status} for ${path}`)
  const data = (await res.json()) as { MediaContainer?: { totalSize?: number; size?: number; Metadata?: Md[] } }
  const list = (data.MediaContainer?.Metadata ?? []) as Md[] & { total?: number }
  list.total = data.MediaContainer?.totalSize ?? data.MediaContainer?.size ?? list.length
  return list
}

async function allItems(baseUrl: string, token: string, key: string, type: string): Promise<Md[]> {
  const out: Md[] = []
  for (let offset = 0; ; offset += PAGE) {
    const page = await plexGet(baseUrl, token, `/library/sections/${key}/all`, {
      type, "X-Plex-Container-Start": String(offset), "X-Plex-Container-Size": String(PAGE),
    })
    out.push(...page)
    if (page.length < PAGE || out.length >= (page.total ?? 0)) break
  }
  return out
}

/** Media dir basenames, mirroring Kometa's asset_folders matching (Assetory's _media_dir_basenames). */
export function mediaDirBasenames(md: Md): string[] {
  const names: string[] = []
  const add = (n: string) => { if (n && !names.includes(n)) names.push(n) }
  for (const m of md.Media ?? []) {
    for (const p of m.Part ?? []) {
      if (!p.file) continue
      const parts = p.file.replace(/\\/g, "/").split("/")
      add(parts.at(-2) ?? "")
    }
  }
  for (const loc of md.Location ?? []) {
    if (loc.path) add(basename(loc.path.replace(/\\/g, "/").replace(/\/+$/, "")))
  }
  return names
}

export type FolderPlexData = { titles: PlexTitle[]; collections: string[] }

/** Titles (with media folders) and collection titles of the given Plex libraries. */
export async function fetchPlexData(
  plexUrl: string,
  token: string,
  libraryKeys: string[],
  type: "movie" | "tv",
): Promise<FolderPlexData> {
  const baseUrl = plexBase(plexUrl)
  const titles: PlexTitle[] = []
  const collections: string[] = []
  for (const key of libraryKeys) {
    const items = await allItems(baseUrl, token, key, type === "movie" ? "1" : "2")
    if (type === "movie") {
      for (const md of items) titles.push({ title: md.title ?? "", year: md.year ?? null, folders: mediaDirBasenames(md) })
    } else {
      // The section listing has no Location for shows: read it per show, in batches.
      const folders = new Map<string, string[]>()
      const keys = items.map((m) => m.ratingKey).filter((k): k is string => !!k)
      for (let i = 0; i < keys.length; i += META_CHUNK) {
        const chunk = keys.slice(i, i + META_CHUNK)
        const metas = await plexGet(baseUrl, token, `/library/metadata/${chunk.join(",")}`)
        for (const md of metas) if (md.ratingKey) folders.set(md.ratingKey, mediaDirBasenames(md))
      }
      for (const md of items) {
        titles.push({ title: md.title ?? "", year: md.year ?? null, folders: folders.get(md.ratingKey ?? "") ?? [] })
      }
    }
    for (const c of await fetchPlexCollections(baseUrl, token, key)) collections.push(c.title)
  }
  return { titles, collections }
}
