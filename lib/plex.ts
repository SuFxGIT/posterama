// lib/plex.ts
// Server-only module — never import in Client Components.
import { basename, dirname } from "path"
import { logger } from "@/lib/logger"

type PlexGuid = { id: string }

type PlexMetadata = {
  addedAt?: number
  Guid?: PlexGuid[]
  Media?: Array<{ Part?: Array<{ file?: string }> }>
}

type PlexAllResponse = {
  MediaContainer: {
    totalSize: number
    Metadata?: PlexMetadata[]
  }
}

const PAGE_SIZE = 200

/**
 * Fetches one page from a Plex library section.
 * Includes `includeGuids=1` so callers can extract tmdb:// GUIDs.
 */
export async function fetchPagedItems(
  baseUrl: string,
  token: string,
  libraryKey: string,
  offset: number,
  pageSize: number
): Promise<{ items: Array<{ dirName: string; guids: string[] }>; total: number }> {
  const url = new URL(`${baseUrl}/library/sections/${libraryKey}/all`)
  url.searchParams.set("X-Plex-Container-Start", String(offset))
  url.searchParams.set("X-Plex-Container-Size", String(pageSize))
  url.searchParams.set("includeGuids", "1")

  const res = await fetch(url.toString(), {
    headers: { "X-Plex-Token": token, Accept: "application/json" },
    signal: AbortSignal.timeout(30000),
  })

  if (!res.ok) {
    throw new Error(`Plex returned HTTP ${res.status} for library ${libraryKey}`)
  }

  const data = (await res.json()) as PlexAllResponse
  const total = data.MediaContainer.totalSize
  const metadata = data.MediaContainer.Metadata ?? []

  const items = metadata.flatMap((item) => {
    const file = item.Media?.[0]?.Part?.[0]?.file
    if (!file) return []
    const dirName = basename(dirname(file))
    const guids = (item.Guid ?? []).map((g) => g.id)
    return [{ dirName, guids }]
  })

  return { items, total }
}

/**
 * Fetches items added to a Plex library section after `sinceSeconds` (epoch seconds).
 * Items are returned by Plex in descending addedAt order — we stop paging once
 * we hit an item older than sinceSeconds.
 */
export async function fetchRecentlyAdded(
  baseUrl: string,
  token: string,
  libraryKey: string,
  sinceSeconds: number
): Promise<Array<{ dirName: string; guids: string[] }>> {
  const results: Array<{ dirName: string; guids: string[] }> = []
  let offset = 0

  while (true) {
    const url = new URL(`${baseUrl}/library/sections/${libraryKey}/recentlyAdded`)
    url.searchParams.set("X-Plex-Container-Start", String(offset))
    url.searchParams.set("X-Plex-Container-Size", String(PAGE_SIZE))
    url.searchParams.set("includeGuids", "1")

    const res = await fetch(url.toString(), {
      headers: { "X-Plex-Token": token, Accept: "application/json" },
      signal: AbortSignal.timeout(30000),
    })

    if (!res.ok) {
      throw new Error(`Plex returned HTTP ${res.status} for library ${libraryKey}`)
    }

    const data = (await res.json()) as PlexAllResponse
    const metadata = data.MediaContainer.Metadata ?? []

    let doneEarly = false
    for (const item of metadata) {
      if (item.addedAt != null && item.addedAt <= sinceSeconds) {
        doneEarly = true
        break
      }
      const file = item.Media?.[0]?.Part?.[0]?.file
      if (!file) continue
      const dirName = basename(dirname(file))
      const guids = (item.Guid ?? []).map((g) => g.id)
      results.push({ dirName, guids })
    }

    if (doneEarly || metadata.length < PAGE_SIZE) break
    offset += metadata.length
  }

  return results
}

/**
 * Paginates all items across the given Plex library keys and returns a
 * `dirName → tmdbId` map built from `tmdb://` GUIDs.
 *
 * Returns an empty map immediately if baseUrl, token, or libraryKeys are absent.
 * Network errors propagate to the caller.
 */
export async function fetchPlexTmdbMap(
  baseUrl: string,
  token: string,
  libraryKeys: string[]
): Promise<Record<string, number>> {
  if (!baseUrl || !token || libraryKeys.length === 0) return {}

  const map: Record<string, number> = {}

  for (const key of libraryKeys) {
    let offset = 0
    let total = Infinity

    while (offset < total) {
      const { items, total: t } = await fetchPagedItems(baseUrl, token, key, offset, PAGE_SIZE)
      total = t

      for (const { dirName, guids } of items) {
        const tmdbGuid = guids.find((g) => g.startsWith("tmdb://"))
        if (!tmdbGuid) continue
        const tmdbId = parseInt(tmdbGuid.slice("tmdb://".length), 10)
        if (Number.isFinite(tmdbId)) map[dirName] = tmdbId
      }

      offset += items.length
      if (items.length === 0) break
    }
  }

  logger.info({ msg: "plex_tmdb_map_built", count: Object.keys(map).length })
  return map
}
