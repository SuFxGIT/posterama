// lib/tmdb.ts
// Server-only module — never import in Client Components.

import { cacheGet, cacheSet } from "@/lib/cache"
import { logger } from "@/lib/logger"

const TMDB_BASE = "https://api.themoviedb.org"
const CACHE_NAME = "tmdb"
const TTL_SHORT  = 24 * 60 * 60 * 1000        // 24 h — search results
const TTL_LONG   = 7 * 24 * 60 * 60 * 1000   // 7 d  — ID lookups & details

export class TmdbConfigError extends Error {
  constructor() {
    super("TMDB API key is not configured")
  }
}

export class TmdbUpstreamError extends Error {
  readonly notFound: boolean
  constructor(public readonly status: number) {
    super(`TMDB returned HTTP ${status}`)
    this.notFound = status === 404
  }
}

export type TmdbSearchResult = {
  tmdbId: number
  mediaType: "movie" | "tv"
  title: string
  originalTitle: string
  year: number | null
  overview: string
  posterPath: string | null
  voteAverage: number
}

export type TmdbMovieDetails = {
  tmdbId: number
  mediaType: "movie"
  title: string
  originalTitle: string
  year: number | null
  overview: string
  tagline: string | null
  genres: string // JSON: [{id, name}]
  runtime: number | null
  voteAverage: number
  imdbId: string | null
  certification: string | null
  posterPath: string | null
  backdropPath: string | null
  status: string | null
  originalLanguage: string
  popularity: number
  syncedAt: number
}

export type TmdbTvDetails = {
  tmdbId: number
  mediaType: "tv"
  title: string
  originalTitle: string
  year: number | null
  overview: string
  tagline: null
  genres: string // JSON: [{id, name}]
  runtime: number | null
  voteAverage: number
  imdbId: string | null
  certification: string | null
  posterPath: string | null
  backdropPath: string | null
  status: string | null
  originalLanguage: string
  popularity: number
  numberOfSeasons: number | null
  numberOfEpisodes: number | null
  firstAirDate: string | null
  lastAirDate: string | null
  inProduction: number // 0 | 1
  networks: string // JSON: [{id, name, logo_path}]
  seasons: string // JSON: [{season_number, episode_count, air_date, name}]
  syncedAt: number
}

async function tmdbFetch(
  path: string,
  params: Record<string, string>,
  apiKey: string,
  ttlMs: number = TTL_LONG,
  bypassCache = false
): Promise<unknown> {
  if (!apiKey) throw new TmdbConfigError()

  const cacheKey =
    path +
    "?" +
    Object.entries(params)
      .sort()
      .map(([k, v]) => `${k}=${v}`)
      .join("&")

  if (!bypassCache) {
    const cached = cacheGet(CACHE_NAME, cacheKey)
    if (cached !== null) {
      logger.debug({ msg: "tmdb_cache_hit", path })
      return cached
    }
  }

  const url = new URL(`${TMDB_BASE}${path}`)
  url.searchParams.set("api_key", apiKey)
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v)
  }

  const t0 = Date.now()
  const res = await fetch(url.toString())
  const ms = Date.now() - t0

  if (!res.ok) {
    logger.warn({ msg: "tmdb_fetch_error", path, status: res.status, ms })
    throw new TmdbUpstreamError(res.status)
  }

  logger.debug({ msg: "tmdb_fetch_ok", path, status: res.status, ms })
  const data = (await res.json()) as unknown
  cacheSet(CACHE_NAME, cacheKey, data, ttlMs)
  return data
}

export async function searchMovies(
  query: string,
  year: number | undefined,
  apiKey: string
): Promise<TmdbSearchResult[]> {
  const params: Record<string, string> = { query }
  if (year != null) params.year = String(year)
  const data = await tmdbFetch("/3/search/movie", params, apiKey, TTL_SHORT)
  const results = (data as { results: Record<string, unknown>[] }).results ?? []
  return results.map((r) => ({
    tmdbId: r.id as number,
    mediaType: "movie" as const,
    title: (r.title as string) ?? "",
    originalTitle: (r.original_title as string) ?? "",
    year: r.release_date ? Number((r.release_date as string).slice(0, 4)) : null,
    overview: (r.overview as string) ?? "",
    posterPath: (r.poster_path as string | null) ?? null,
    voteAverage: (r.vote_average as number) ?? 0,
  }))
}

export async function searchTv(
  query: string,
  year: number | undefined,
  apiKey: string
): Promise<TmdbSearchResult[]> {
  const params: Record<string, string> = { query }
  if (year != null) params.first_air_date_year = String(year)
  const data = await tmdbFetch("/3/search/tv", params, apiKey, TTL_SHORT)
  const results = (data as { results: Record<string, unknown>[] }).results ?? []
  return results.map((r) => ({
    tmdbId: r.id as number,
    mediaType: "tv" as const,
    title: (r.name as string) ?? "",
    originalTitle: (r.original_name as string) ?? "",
    year: r.first_air_date ? Number((r.first_air_date as string).slice(0, 4)) : null,
    overview: (r.overview as string) ?? "",
    posterPath: (r.poster_path as string | null) ?? null,
    voteAverage: (r.vote_average as number) ?? 0,
  }))
}

export type TmdbCollectionSearchResult = {
  tmdbId: number
  title: string
  overview: string
  posterPath: string | null
}

export async function searchCollections(
  query: string,
  apiKey: string
): Promise<TmdbCollectionSearchResult[]> {
  const data = await tmdbFetch("/3/search/collection", { query }, apiKey, TTL_SHORT)
  const results = (data as { results: Record<string, unknown>[] }).results ?? []
  return results.map((r) => ({
    tmdbId: r.id as number,
    title: (r.name as string) ?? "",
    overview: (r.overview as string) ?? "",
    posterPath: (r.poster_path as string | null) ?? null,
  }))
}

function cleanTitle(title: string): string {
  return title
    .replace(/[:\-–—!?'"",]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
}

export async function findBestCollectionMatch(
  title: string,
  apiKey: string
): Promise<{ tmdbId: number; tmdbPosterPath: string | null } | null> {
  try {
    const results = await searchCollections(title, apiKey)
    const cleaned = cleanTitle(title)
    // Plex names collections "Harry Potter"; TMDB calls them "Harry Potter Collection"
    const match =
      results.find((r) => cleanTitle(r.title) === cleaned) ??
      results.find((r) => cleanTitle(r.title) === `${cleaned} collection`) ??
      null
    if (!match) return null
    return { tmdbId: match.tmdbId, tmdbPosterPath: match.posterPath }
  } catch (err) {
    logger.debug({ msg: "collection_tmdb_enrich_failed", title, err: err instanceof Error ? err.message : String(err) })
    return null
  }
}

export async function getCollectionDetails(
  tmdbId: number,
  apiKey: string,
  bypassCache = false
): Promise<{
  tmdbPosterPath: string | null
  name: string | null
  overview: string | null
  parts: { id: number; title: string; year: number | null }[]
}> {
  const data = await tmdbFetch(`/3/collection/${tmdbId}`, {}, apiKey, TTL_LONG, bypassCache)
  const d = data as Record<string, unknown>
  const rawParts = (d.parts as Record<string, unknown>[] | undefined) ?? []
  const parts = rawParts.map((p) => {
    const releaseDate = p.release_date as string | undefined
    const year = releaseDate && releaseDate.length >= 4
      ? parseInt(releaseDate.slice(0, 4), 10) || null
      : null
    return {
      id: p.id as number,
      title: (p.title as string) ?? "",
      year,
    }
  })
  return {
    tmdbPosterPath: (d.poster_path as string | null) ?? null,
    name: (d.name as string | null) ?? null,
    overview: (d.overview as string | null) ?? null,
    parts,
  }
}

export async function findByImdbId(
  imdbId: string,
  mediaType: "movie" | "tv",
  apiKey: string
): Promise<TmdbSearchResult> {
  const data = await tmdbFetch(
    `/3/find/${encodeURIComponent(imdbId)}`,
    { external_source: "imdb_id" },
    apiKey
  )
  const payload = data as {
    movie_results: Record<string, unknown>[]
    tv_results: Record<string, unknown>[]
  }
  if (mediaType === "movie") {
    const r = payload.movie_results[0]
    if (!r) throw new TmdbUpstreamError(404)
    return {
      tmdbId: r.id as number,
      mediaType: "movie",
      title: (r.title as string) ?? "",
      originalTitle: (r.original_title as string) ?? "",
      year: r.release_date ? Number((r.release_date as string).slice(0, 4)) : null,
      overview: (r.overview as string) ?? "",
      posterPath: (r.poster_path as string | null) ?? null,
      voteAverage: (r.vote_average as number) ?? 0,
    }
  } else {
    const r = payload.tv_results[0]
    if (!r) throw new TmdbUpstreamError(404)
    return {
      tmdbId: r.id as number,
      mediaType: "tv",
      title: (r.name as string) ?? "",
      originalTitle: (r.original_name as string) ?? "",
      year: r.first_air_date ? Number((r.first_air_date as string).slice(0, 4)) : null,
      overview: (r.overview as string) ?? "",
      posterPath: (r.poster_path as string | null) ?? null,
      voteAverage: (r.vote_average as number) ?? 0,
    }
  }
}

function extractUsCertMovie(releaseDates: unknown): string | null {
  const rd = releaseDates as {
    results?: { iso_3166_1: string; release_dates: { certification: string }[] }[]
  }
  return (
    rd.results
      ?.find((r) => r.iso_3166_1 === "US")
      ?.release_dates.find((d) => d.certification)?.certification ?? null
  )
}

function extractUsCertTv(contentRatings: unknown): string | null {
  const cr = contentRatings as {
    results?: { iso_3166_1: string; rating: string }[]
  }
  return cr.results?.find((r) => r.iso_3166_1 === "US")?.rating ?? null
}

export async function getMovieDetails(
  tmdbId: number,
  apiKey: string,
  bypassCache = false
): Promise<TmdbMovieDetails> {
  const data = await tmdbFetch(
    `/3/movie/${tmdbId}`,
    { append_to_response: "release_dates,external_ids" },
    apiKey,
    TTL_LONG,
    bypassCache
  )
  const m = data as Record<string, unknown>
  return {
    tmdbId: m.id as number,
    mediaType: "movie",
    title: (m.title as string) ?? "",
    originalTitle: (m.original_title as string) ?? "",
    year: m.release_date ? Number((m.release_date as string).slice(0, 4)) : null,
    overview: (m.overview as string) ?? "",
    tagline: (m.tagline as string | null) ?? null,
    genres: JSON.stringify((m.genres as unknown[]) ?? []),
    runtime: (m.runtime as number | null) ?? null,
    voteAverage: (m.vote_average as number) ?? 0,
    imdbId: ((m.external_ids as Record<string, string> | null)?.imdb_id) ?? null,
    certification: extractUsCertMovie(m.release_dates),
    posterPath: (m.poster_path as string | null) ?? null,
    backdropPath: (m.backdrop_path as string | null) ?? null,
    status: (m.status as string | null) ?? null,
    originalLanguage: (m.original_language as string) ?? "",
    popularity: (m.popularity as number) ?? 0,
    syncedAt: Date.now(),
  }
}

export async function getTvDetails(
  tmdbId: number,
  apiKey: string,
  bypassCache = false
): Promise<TmdbTvDetails> {
  const data = await tmdbFetch(
    `/3/tv/${tmdbId}`,
    { append_to_response: "content_ratings,external_ids" },
    apiKey,
    TTL_LONG,
    bypassCache
  )
  const t = data as Record<string, unknown>
  const runTimes = t.episode_run_time as number[] | null
  return {
    tmdbId: t.id as number,
    mediaType: "tv",
    title: (t.name as string) ?? "",
    originalTitle: (t.original_name as string) ?? "",
    year: t.first_air_date ? Number((t.first_air_date as string).slice(0, 4)) : null,
    overview: (t.overview as string) ?? "",
    tagline: null,
    genres: JSON.stringify((t.genres as unknown[]) ?? []),
    runtime: Array.isArray(runTimes) && runTimes.length > 0 ? runTimes[0]! : null,
    voteAverage: (t.vote_average as number) ?? 0,
    imdbId: ((t.external_ids as Record<string, string> | null)?.imdb_id) ?? null,
    certification: extractUsCertTv(t.content_ratings),
    posterPath: (t.poster_path as string | null) ?? null,
    backdropPath: (t.backdrop_path as string | null) ?? null,
    status: (t.status as string | null) ?? null,
    originalLanguage: (t.original_language as string) ?? "",
    popularity: (t.popularity as number) ?? 0,
    numberOfSeasons: (t.number_of_seasons as number | null) ?? null,
    numberOfEpisodes: (t.number_of_episodes as number | null) ?? null,
    firstAirDate: (t.first_air_date as string | null) ?? null,
    lastAirDate: (t.last_air_date as string | null) ?? null,
    inProduction: (t.in_production as boolean) ? 1 : 0,
    networks: JSON.stringify((t.networks as unknown[]) ?? []),
    seasons: JSON.stringify((t.seasons as unknown[]) ?? []),
    syncedAt: Date.now(),
  }
}
