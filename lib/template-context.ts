// lib/template-context.ts
import { join } from "path"
import * as nw from "number-to-words"
import type { MediaItem, PlexCollection } from "@/lib/schema"
import { splitTitle } from "@/lib/title-lines"

export type TemplateContext = Record<string, unknown>

export type MetadataOverrides = {
  title?: string
  year?: number
  tagline?: string
  genre1?: string
  genre2?: string
  certification?: string
  status?: string
  seasonNumber?: number
  seasonName?: string
  seasonLabel?: string
  networkName?: string
}

/** "Season 1", or "Specials" for season 0: what a season poster says, whatever TMDB named the season. */
export function seasonLabelFor(seasonNumber: number | null | undefined): string | null {
  if (seasonNumber == null) return null
  return seasonNumber === 0 ? "Specials" : `Season ${seasonNumber}`
}

/** "Season Two", or "Specials" for season 0. */
export function seasonLabelWordsFor(seasonNumber: number | null | undefined): string | null {
  if (seasonNumber == null) return null
  if (seasonNumber === 0) return "Specials"
  const words = nw.toWords(seasonNumber).replace(/\b[a-z]/g, (c) => c.toUpperCase())
  return `Season ${words}`
}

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
  fallbackMediaType?: "movie" | "tv" | null
  metadataOverrides?: MetadataOverrides
}): TemplateContext {
  const {
    templateDir, mediaItem, collection, logoPath,
    seasonNumber, collectionMemberCount,
    fallbackMediaType, metadataOverrides,
  } = params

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

  // ── Phase 1: build base context ──────────────────────────────────────────
  let ctx: TemplateContext

  if (collection) {
    ctx = {
      ...engineVars,
      ...nullMetadata,
      title: collection.title,
      tmdbId: collection.tmdbId,
      isCollection: true,
      collectionMemberCount: collectionMemberCount ?? null,
    }
  } else if (mediaItem) {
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

    ctx = {
      ...engineVars,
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
      inProduction,
      networks: mediaItem.networks,
      seasons: mediaItem.seasons,
      syncedAt: mediaItem.syncedAt,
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
  } else {
    ctx = { ...engineVars, ...nullMetadata }
  }

  // A season poster stays a season poster even when the show has no TMDB match.
  if (ctx.seasonNumber == null && seasonNumber != null) {
    ctx.seasonNumber = seasonNumber
    ctx.isSeason = true
  }

  // ── Phase 2: fallbackMediaType (nullMetadata path only) ──────────────────
  if (mediaItem === null && collection === null && fallbackMediaType != null) {
    ctx.mediaType = fallbackMediaType
    ctx.isTv = fallbackMediaType === "tv"
    ctx.isMovie = fallbackMediaType === "movie"
  }

  // ── Phase 3: metadataOverrides patch ─────────────────────────────────────
  if (metadataOverrides !== undefined) {
    if (metadataOverrides.title !== undefined)         ctx.title         = metadataOverrides.title
    if (metadataOverrides.year !== undefined)          ctx.year          = metadataOverrides.year
    if (metadataOverrides.tagline !== undefined)       ctx.tagline       = metadataOverrides.tagline
    if (metadataOverrides.certification !== undefined) ctx.certification = metadataOverrides.certification
    if (metadataOverrides.networkName !== undefined)   ctx.networkName   = metadataOverrides.networkName
    if (metadataOverrides.seasonName !== undefined)    ctx.seasonName    = metadataOverrides.seasonName

    if (metadataOverrides.seasonNumber !== undefined) {
      ctx.seasonNumber = metadataOverrides.seasonNumber
      ctx.isSeason     = true
    }

    if (metadataOverrides.status !== undefined) {
      const s = metadataOverrides.status
      ctx.status      = s
      ctx.isEnded     = s === "Ended"
      ctx.isReturning = s === "Returning Series"
      ctx.isCanceled  = s === "Canceled"
    }

    const genreOverridden =
      metadataOverrides.genre1 !== undefined || metadataOverrides.genre2 !== undefined
    if (genreOverridden) {
      if (metadataOverrides.genre1 !== undefined) ctx.genre1 = metadataOverrides.genre1
      if (metadataOverrides.genre2 !== undefined) ctx.genre2 = metadataOverrides.genre2
      ctx.genreList = ([ctx.genre1, ctx.genre2] as (string | null | undefined)[])
        .filter((g): g is string => typeof g === "string" && g.length > 0)
    }
  }

  const labelOverride = metadataOverrides?.seasonLabel !== undefined && ctx.isSeason ? metadataOverrides.seasonLabel : undefined
  ctx.seasonLabel = labelOverride ?? seasonLabelFor(ctx.seasonNumber as number | null | undefined)
  ctx.seasonLabelWords = labelOverride ?? seasonLabelWordsFor(ctx.seasonNumber as number | null | undefined)

  // A long title as a big first line and a smaller second one ("" when it fits on one)
  const [titleLine1, titleLine2] = splitTitle(typeof ctx.title === "string" ? ctx.title : null)
  ctx.titleLine1 = titleLine1 || null
  ctx.titleLine2 = titleLine2

  return ctx
}
