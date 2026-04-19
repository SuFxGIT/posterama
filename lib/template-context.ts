// lib/template-context.ts
import { join } from "path"
import type { MediaItem, PlexCollection } from "@/lib/schema"

export type TemplateContext = Record<string, unknown>

type SeasonSummary = {
  seasonNumber: number
  name: string
  episodeCount: number
}

function safeJsonParse<T>(s: string | null | undefined): T | null {
  if (!s) return null
  try {
    return JSON.parse(s) as T
  } catch {
    return null
  }
}

export function buildTemplateContext(params: {
  templateDir: string
  mediaItem: MediaItem | null
  collection: PlexCollection | null
  logoPath: string | null
  seasonNumber?: number | null
  collectionMemberCount?: number | null
}): TemplateContext {
  const { templateDir, mediaItem, collection, logoPath, seasonNumber, collectionMemberCount } = params

  const engineVars = {
    logoPath,
    posterWidth: 1000,
    posterHeight: 1500,
    templateResources: join(templateDir, "resources"),
    hasLogo: logoPath !== null,
  }

  const nullMetadata = {
    title: null,
    tmdbId: null,
    mediaType: null,
    originalTitle: null,
    year: null,
    overview: null,
    tagline: null,
    genres: null,
    runtime: null,
    voteAverage: null,
    imdbId: null,
    certification: null,
    posterPath: null,
    backdropPath: null,
    status: null,
    originalLanguage: null,
    popularity: null,
    numberOfSeasons: null,
    numberOfEpisodes: null,
    firstAirDate: null,
    lastAirDate: null,
    inProduction: false,
    networks: null,
    seasons: null,
    syncedAt: null,
    isTv: false,
    isMovie: false,
    isCollection: false,
    isEnded: false,
    isReturning: false,
    isCanceled: false,
    isInProduction: false,
    genreList: [] as string[],
    genre1: null,
    genre2: null,
    networkName: null,
    seasonList: [] as SeasonSummary[],
    voteAverageRounded: null,
    seasonCount: null,
    episodeCount: null,
    seasonNumber: null,
    seasonName: null,
    seasonEpisodeCount: null,
    isSeason: false,
    collectionMemberCount: null,
  }

  if (collection) {
    return {
      ...engineVars,
      ...nullMetadata,
      title: collection.title,
      tmdbId: collection.tmdbId ?? null,
      isCollection: true,
      collectionMemberCount: collectionMemberCount ?? null,
    }
  }

  if (!mediaItem) {
    return { ...engineVars, ...nullMetadata }
  }

  // Build from MediaItem
  const genres = safeJsonParse<{ id: number; name: string }[]>(mediaItem.genres) ?? []
  const networks =
    safeJsonParse<{ id: number; name: string; logo_path: string | null }[]>(mediaItem.networks) ?? []
  const seasonsRaw =
    safeJsonParse<{ season_number: number; episode_count: number; air_date: string; name: string }[]>(
      mediaItem.seasons,
    ) ?? []

  const genreList = genres.map((g) => g.name)
  const networkName = networks[0]?.name ?? null
  const seasonList: SeasonSummary[] = seasonsRaw.map((s) => ({
    seasonNumber: s.season_number,
    name: s.name,
    episodeCount: s.episode_count,
  }))

  const isTv = mediaItem.mediaType === "tv"
  const isMovie = mediaItem.mediaType === "movie"
  const status = mediaItem.status
  const inProduction = mediaItem.inProduction === 1

  const resolvedSeasonNumber = seasonNumber ?? null
  let seasonName: string | null = null
  let seasonEpisodeCount: number | null = null
  if (resolvedSeasonNumber !== null) {
    const s = seasonList.find((x) => x.seasonNumber === resolvedSeasonNumber)
    seasonName = s?.name ?? null
    seasonEpisodeCount = s?.episodeCount ?? null
  }

  const voteAverageRounded =
    mediaItem.voteAverage != null ? Math.round(mediaItem.voteAverage * 10) / 10 : null

  return {
    ...engineVars,
    // All raw MediaItem fields
    tmdbId: mediaItem.tmdbId,
    mediaType: mediaItem.mediaType,
    title: mediaItem.title,
    originalTitle: mediaItem.originalTitle,
    year: mediaItem.year,
    overview: mediaItem.overview,
    tagline: mediaItem.tagline,
    genres: mediaItem.genres,
    runtime: mediaItem.runtime,
    voteAverage: mediaItem.voteAverage,
    imdbId: mediaItem.imdbId,
    certification: mediaItem.certification,
    posterPath: mediaItem.posterPath,
    backdropPath: mediaItem.backdropPath,
    status,
    originalLanguage: mediaItem.originalLanguage,
    popularity: mediaItem.popularity,
    numberOfSeasons: mediaItem.numberOfSeasons,
    numberOfEpisodes: mediaItem.numberOfEpisodes,
    firstAirDate: mediaItem.firstAirDate,
    lastAirDate: mediaItem.lastAirDate,
    inProduction, // boolean override of the 0|1 integer
    networks: mediaItem.networks,
    seasons: mediaItem.seasons,
    syncedAt: mediaItem.syncedAt,
    // Derived
    isTv,
    isMovie,
    isCollection: false,
    isEnded: status === "Ended",
    isReturning: status === "Returning Series",
    isCanceled: status === "Canceled",
    isInProduction: inProduction,
    genreList,
    genre1: genreList[0] ?? null,
    genre2: genreList[1] ?? null,
    networkName,
    seasonList,
    voteAverageRounded,
    seasonCount: mediaItem.numberOfSeasons ?? null,
    episodeCount: mediaItem.numberOfEpisodes ?? null,
    seasonNumber: resolvedSeasonNumber,
    seasonName,
    seasonEpisodeCount,
    isSeason: resolvedSeasonNumber !== null,
    collectionMemberCount: null,
  }
}
