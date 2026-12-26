// lib/plex.ts
// Server-only module — never import in Client Components.
import { basename, dirname } from "path"
import { logger } from "@/lib/logger"

type PlexGuid = { id: string }

type PlexMetadata = {
  ratingKey?: string
  title?: string
  year?: number
  summary?: string
  addedAt?: number
  grandparentRatingKey?: string
  Guid?: PlexGuid[]
  type?: string
  Media?: Array<{ Part?: Array<{ file?: string }> }>
}

type PlexAllResponse = {
  MediaContainer: {
    totalSize: number
    Metadata?: PlexMetadata[]
  }
}

/**
 * Extracts a TMDB numeric ID from a Plex GUID array.
 * Returns null if no tmdb:// GUID is present or if the ID is not a valid integer.
 */
/** Plex answers 404 to "//library/…", so a saved URL like "http://host:32400/" must lose its trailing slash. */
export function plexBase(url: string): string {
  return url.replace(/\/+$/, "")
}

/**
 * fetch for Plex. Plex closes idle keep-alive connections, and a request that goes out
 * on one it has just closed fails at once with "fetch failed" (nothing reaches Plex).
 * Plex calls are reads, so a network failure like that is retried once on a fresh
 * connection. Timeouts and aborts are not retried.
 */
export async function plexFetch(url: string | URL, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (err) {
    const name = err instanceof Error ? err.name : ""
    if (name === "AbortError" || name === "TimeoutError" || init.signal?.aborted) throw err
    const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : undefined
    logger.warn({ msg: "plex_fetch_retry", err: err instanceof Error ? err.message : String(err), cause })
    await new Promise((r) => setTimeout(r, 250))
    return fetch(url, init)
  }
}

export function parseTmdbGuid(guids: string[]): number | null {
  const guid = guids.find((g) => g.startsWith("tmdb://"))
  if (!guid) return null
  const id = parseInt(guid.slice("tmdb://".length), 10)
  return Number.isFinite(id) ? id : null
}

function dirNameFromFile(file: string, folderType: "movie" | "tv"): string {
  return folderType === "movie"
    ? basename(dirname(file))
    : basename(dirname(dirname(file)))
}

type PlexSectionsResponse = {
  MediaContainer?: { Directory?: Array<{ key?: string | number; Location?: Array<{ path?: string }> }> }
}

/** A library's root folders as Plex has them ("/data/media/tv"); [] when Plex does not say. */
async function fetchSectionRoots(baseUrl: string, token: string, libraryKey: string): Promise<string[]> {
  try {
    const res = await plexFetch(`${plexBase(baseUrl)}/library/sections`, {
      headers: { "X-Plex-Token": token, Accept: "application/json" },
      signal: AbortSignal.timeout(30000),
    })
    if (!res.ok) return []
    const data = (await res.json()) as PlexSectionsResponse
    const section = data.MediaContainer?.Directory?.find((d) => String(d.key) === String(libraryKey))
    return (section?.Location ?? []).map((l) => l.path).filter((p): p is string => !!p)
  } catch {
    return []
  }
}

/**
 * A show's folder from one of its episode files. Episodes can sit straight in the show
 * folder (no season folders) or deeper than the season folder (release subfolders), so
 * the show's folder is the first one under the library root. Without a known root it
 * falls back to the season folder's parent. A file straight in the root has no show folder.
 */
export function showDirFromFile(file: string, roots: string[]): string | null {
  const prefixes = roots.map((r) => r.replace(/\/+$/, "") + "/").sort((a, b) => b.length - a.length)
  for (const prefix of prefixes) {
    if (!file.startsWith(prefix)) continue
    const parts = file.slice(prefix.length).split("/")
    return parts.length > 1 && parts[0] ? parts[0] : null
  }
  return dirNameFromFile(file, "tv")
}

/** Low-level: fetches one page from /library/sections/{key}/all. */
async function fetchPlexPage(
  baseUrl: string,
  token: string,
  key: string,
  params: Record<string, string>,
  offset: number,
  pageSize: number = PAGE_SIZE
): Promise<{ total: number; metadata: PlexMetadata[] }> {
  baseUrl = plexBase(baseUrl)
  const url = new URL(`${baseUrl}/library/sections/${key}/all`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  url.searchParams.set("X-Plex-Container-Start", String(offset))
  url.searchParams.set("X-Plex-Container-Size", String(pageSize))

  const t0 = Date.now()
  const res = await plexFetch(url.toString(), {
    headers: { "X-Plex-Token": token, Accept: "application/json" },
    signal: AbortSignal.timeout(30000),
  })
  if (!res.ok) {
    logger.warn({ msg: "plex_fetch_error", libraryKey: key, status: res.status, ms: Date.now() - t0 })
    throw new Error(`Plex returned HTTP ${res.status} for library ${key}`)
  }
  logger.debug({ msg: "plex_fetch_ok", libraryKey: key, offset, status: res.status, ms: Date.now() - t0 })
  const data = (await res.json()) as PlexAllResponse
  return { total: data.MediaContainer.totalSize, metadata: data.MediaContainer.Metadata ?? [] }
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
  pageSize: number,
  folderType: "movie" | "tv"
): Promise<{ items: Array<{ dirName: string; guids: string[] }>; total: number }> {
  baseUrl = plexBase(baseUrl)
  const { total, metadata } = await fetchPlexPage(
    baseUrl, token, libraryKey,
    { type: folderType === "movie" ? "1" : "4", includeGuids: "1" },
    offset,
    pageSize
  )

  const items = metadata.flatMap((item) => {
    const file = item.Media?.[0]?.Part?.[0]?.file
    if (!file) return []
    const dirName = dirNameFromFile(file, folderType)
    const guids = (item.Guid ?? []).map((g) => g.id)
    return [{ dirName, guids }]
  })

  return { items, total }
}

/**
 * Fetches items added to a Plex library section after `sinceSeconds` (epoch seconds).
 * Uses server-side `addedAt>>=` filtering and the /all endpoint.
 * For TV sections, uses a two-pass approach: Pass 1 fetches all shows (type=2) to
 * build a ratingKey → TMDB ID map; Pass 2 fetches recently-added episodes (type=4)
 * and resolves show-level TMDB GUIDs via grandparentRatingKey. Deduplicates by show folder.
 */
export async function fetchRecentlyAdded(
  baseUrl: string,
  token: string,
  libraryKey: string,
  sinceSeconds: number,
  folderType: "movie" | "tv"
): Promise<Array<{ dirName: string; guids: string[] }>> {
  baseUrl = plexBase(baseUrl)
  // Movie path: single-pass, type=1, raw URL to preserve addedAt>>= operator.
  if (folderType === "movie") {
    const results: Array<{ dirName: string; guids: string[] }> = []
    let offset = 0

    while (true) {
      const params = new URLSearchParams({
        type: "1",
        sort: "addedAt:desc",
        includeGuids: "1",
        "X-Plex-Container-Start": String(offset),
        "X-Plex-Container-Size": String(PAGE_SIZE),
      })
      const url = `${baseUrl}/library/sections/${libraryKey}/all?${params.toString()}&addedAt>>=${sinceSeconds}`

      const t0movie = Date.now()
    const res = await plexFetch(url, {
        headers: { "X-Plex-Token": token, Accept: "application/json" },
        signal: AbortSignal.timeout(30000),
      })
      if (!res.ok) {
        logger.warn({ msg: "plex_recently_added_error", folderType: "movie", libraryKey, status: res.status, ms: Date.now() - t0movie })
        throw new Error(`Plex returned HTTP ${res.status} for library ${libraryKey}`)
      }
      logger.debug({ msg: "plex_recently_added_page", folderType: "movie", libraryKey, offset, ms: Date.now() - t0movie })

      const data = (await res.json()) as PlexAllResponse
      const metadata = data.MediaContainer.Metadata ?? []

      for (const item of metadata) {
        const file = item.Media?.[0]?.Part?.[0]?.file
        if (!file) continue
        results.push({
          dirName: dirNameFromFile(file, "movie"),
          guids: (item.Guid ?? []).map((g) => g.id),
        })
      }

      if (metadata.length < PAGE_SIZE) break
      offset += metadata.length
    }

    return results
  }

  // TV path: two-pass.
  // Pass 1 — build ratingKey → tmdbId map for ALL shows (no addedAt filter).
  const ratingKeyMap = await buildShowRatingKeyMap(baseUrl, token, libraryKey)

  // Pass 2 — fetch recently-added episodes (type=4) with addedAt filter.
  // Raw URL construction preserves the >>= operator (URLSearchParams would encode it).
  const episodes: Array<{ file: string; guids: string[] }> = []
  let offset = 0

  while (true) {
    const params = new URLSearchParams({
      type: "4",
      sort: "addedAt:desc",
      includeGuids: "1",
      "X-Plex-Container-Start": String(offset),
      "X-Plex-Container-Size": String(PAGE_SIZE),
    })
    const url = `${baseUrl}/library/sections/${libraryKey}/all?${params.toString()}&addedAt>>=${sinceSeconds}`

    const t0tv = Date.now()
    const res = await plexFetch(url, {
      headers: { "X-Plex-Token": token, Accept: "application/json" },
      signal: AbortSignal.timeout(30000),
    })
    if (!res.ok) {
      logger.warn({ msg: "plex_recently_added_error", folderType: "tv", libraryKey, status: res.status, ms: Date.now() - t0tv })
      throw new Error(`Plex returned HTTP ${res.status} for library ${libraryKey}`)
    }
    logger.debug({ msg: "plex_recently_added_page", folderType: "tv", libraryKey, offset, ms: Date.now() - t0tv })

    const data = (await res.json()) as PlexAllResponse
    const metadata = data.MediaContainer.Metadata ?? []

    for (const item of metadata) {
      const file = item.Media?.[0]?.Part?.[0]?.file
      if (!file) continue

      // Resolve show-level TMDB GUID via grandparentRatingKey.
      // Do NOT fall back to episode-level GUIDs — episode TMDB IDs ≠ show TMDB IDs.
      const tmdbId = item.grandparentRatingKey
        ? ratingKeyMap.get(item.grandparentRatingKey)
        : undefined
      const guids = tmdbId !== undefined ? [`tmdb://${tmdbId}`] : []

      episodes.push({ file, guids })
    }

    if (metadata.length < PAGE_SIZE) break
    offset += metadata.length
  }

  // The show folder is read against the library root, so flat shows and release
  // subfolders do not turn the library or a season folder into a "show".
  const roots = episodes.length > 0 ? await fetchSectionRoots(baseUrl, token, libraryKey) : []
  const results = episodes.flatMap(({ file, guids }) => {
    const dirName = showDirFromFile(file, roots)
    return dirName ? [{ dirName, guids }] : []
  })

  // Deduplicate by show folder. addedAt:desc means first occurrence = most recent episode.
  const seen = new Set<string>()
  return results.filter((item) => {
    if (seen.has(item.dirName)) return false
    seen.add(item.dirName)
    return true
  })
}

/**
 * Fetches all collections from a Plex library section (type=18), paginated.
 * Returns title, ratingKey, and summary for each collection.
 */
export async function fetchPlexCollections(
  baseUrl: string,
  token: string,
  libraryKey: string
): Promise<Array<{ title: string; ratingKey: string; summary: string | null; thumbUrl: string }>> {
  baseUrl = plexBase(baseUrl)
  const results: Array<{ title: string; ratingKey: string; summary: string | null; thumbUrl: string }> = []
  let offset = 0

  while (true) {
    const { metadata } = await fetchPlexPage(baseUrl, token, libraryKey, { type: "18" }, offset)

    for (const item of metadata) {
      if (!item.ratingKey || !item.title) continue
      results.push({
        title: item.title,
        ratingKey: item.ratingKey,
        summary: item.summary ?? null,
        thumbUrl: `${baseUrl}/library/metadata/${item.ratingKey}/thumb?X-Plex-Token=${token}`,
      })
    }

    if (metadata.length < PAGE_SIZE) break
    offset += metadata.length
  }

  return results
}

/**
 * Fetches the member items of a Plex collection, paginated.
 * Returns title, TMDB ID, and media type for each member.
 * Requires includeGuids=1 so Plex returns Guid[] per item.
 */
export type PlexCollectionMember = { title: string; tmdbId: number | null; mediaType: "movie" | "tv" | null; year?: number | null }

export async function fetchPlexCollectionMembers(
  baseUrl: string,
  token: string,
  ratingKey: string
): Promise<PlexCollectionMember[]> {
  baseUrl = plexBase(baseUrl)
  const results: PlexCollectionMember[] = []
  let offset = 0

  while (true) {
    const url = new URL(`${baseUrl}/library/metadata/${ratingKey}/children`)
    url.searchParams.set("includeGuids", "1")
    url.searchParams.set("X-Plex-Container-Start", String(offset))
    url.searchParams.set("X-Plex-Container-Size", String(PAGE_SIZE))

    const t0col = Date.now()
    const res = await plexFetch(url.toString(), {
      headers: { "X-Plex-Token": token, Accept: "application/json" },
      signal: AbortSignal.timeout(30000),
    })

    if (!res.ok) {
      logger.warn({ msg: "plex_collection_members_error", ratingKey, status: res.status, ms: Date.now() - t0col })
      throw new Error(`Plex returned HTTP ${res.status} for collection ${ratingKey} children`)
    }
    logger.debug({ msg: "plex_collection_members_page", ratingKey, offset, ms: Date.now() - t0col })

    const data = (await res.json()) as PlexAllResponse
    const metadata = data.MediaContainer.Metadata ?? []

    for (const item of metadata) {
      const title = item.title
      if (!title) continue
      const tmdbId = parseTmdbGuid(item.Guid?.map((g) => g.id) ?? [])
      const mediaType: "movie" | "tv" | null =
        item.type === "movie" ? "movie" : item.type === "show" ? "tv" : null
      results.push({ title, tmdbId, mediaType, year: item.year ?? null })
    }

    if (metadata.length < PAGE_SIZE) break
    offset += metadata.length
  }

  return results
}

/**
 * Fetches all TV show items from a Plex library section (type=2) and returns
 * a map of ratingKey → TMDB ID. Only shows with a tmdb:// GUID are included.
 * No addedAt filter — all shows must be fetched regardless of age because an
 * old show may have a recently-added episode.
 */
async function buildShowRatingKeyMap(
  baseUrl: string,
  token: string,
  libraryKey: string
): Promise<Map<string, number>> {
  baseUrl = plexBase(baseUrl)
  const map = new Map<string, number>()
  let offset = 0
  let total = Infinity

  while (offset < total) {
    const { total: t, metadata } = await fetchPlexPage(
      baseUrl, token, libraryKey,
      { type: "2", includeGuids: "1" },
      offset
    )
    total = t

    for (const item of metadata) {
      if (!item.ratingKey) continue
      const tmdbId = parseTmdbGuid((item.Guid ?? []).map((g) => g.id))
      if (tmdbId !== null) map.set(item.ratingKey, tmdbId)
    }

    offset += metadata.length
    if (metadata.length === 0) break
  }

  return map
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
  libraryKeys: string[],
  folderType: "movie" | "tv"
): Promise<Record<string, number>> {
  baseUrl = plexBase(baseUrl)
  if (!baseUrl || !token || libraryKeys.length === 0) return {}

  const map: Record<string, number> = {}

  for (const key of libraryKeys) {
    if (folderType === "movie") {
      // Movie mode: fetchPagedItems handles type=1 and file path extraction
      let offset = 0
      let total = Infinity
      while (offset < total) {
        const { items, total: t } = await fetchPagedItems(baseUrl, token, key, offset, PAGE_SIZE, "movie")
        total = t
        for (const { dirName, guids } of items) {
          const tmdbId = parseTmdbGuid(guids)
          if (tmdbId !== null) map[dirName] = tmdbId
        }
        offset += items.length
        if (items.length === 0) break
      }
    } else {
      // TV mode: two-pass
      // Pass 1 — build ratingKey → tmdbId map for all shows in this library
      const ratingKeyMap = await buildShowRatingKeyMap(baseUrl, token, key)
      // pendingRatingKeys seeds Pass 2's early-exit with TMDB-matched shows only.
      // Non-TMDB shows are excluded — they were never emitted anyway.
      const pendingRatingKeys = new Set(ratingKeyMap.keys())

      if (pendingRatingKeys.size === 0) continue

      // Pass 2 — fetch episode items (type=4).
      // One episode per show is sufficient; exit early once all shows are covered.
      const showFiles: Array<{ file: string; tmdbId: number }> = []
      {
        let offset = 0
        let total = Infinity
        while (offset < total && pendingRatingKeys.size > 0) {
          const { total: t, metadata } = await fetchPlexPage(
            baseUrl, token, key,
            { type: "4" },
            offset
          )
          total = t

          for (const item of metadata) {
            const gpKey = item.grandparentRatingKey
            if (!gpKey || !pendingRatingKeys.has(gpKey)) continue
            const file = item.Media?.[0]?.Part?.[0]?.file
            if (file) {
              const tmdbId = ratingKeyMap.get(gpKey)
              if (tmdbId !== undefined) showFiles.push({ file, tmdbId })
            }
            // Drain regardless of whether a file or tmdbId was found
            pendingRatingKeys.delete(gpKey)
          }

          offset += metadata.length
          if (metadata.length === 0) break
        }
      }

      // Show folders are read against the library root (flat shows, release subfolders)
      const roots = showFiles.length > 0 ? await fetchSectionRoots(baseUrl, token, key) : []
      for (const { file, tmdbId } of showFiles) {
        const dirName = showDirFromFile(file, roots)
        if (dirName) map[dirName] = tmdbId
      }
    }
  }

  logger.info({ msg: "plex_tmdb_map_built", count: Object.keys(map).length })
  return map
}
