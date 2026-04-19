// @vitest-environment node
import { describe, it, expect } from "vitest"
import { buildTemplateContext } from "@/lib/template-context"
import type { MediaItem } from "@/lib/schema"
import type { PlexCollection } from "@/lib/schema"

const BASE_ITEM: MediaItem = {
  tmdbId: 42,
  mediaType: "tv",
  title: "The Bear",
  originalTitle: "The Bear",
  year: 2022,
  overview: "A show",
  tagline: null,
  genres: JSON.stringify([{ id: 1, name: "Drama" }, { id: 2, name: "Comedy" }]),
  runtime: 30,
  voteAverage: 8.7,
  imdbId: "tt123",
  certification: null,
  posterPath: "/poster.jpg",
  backdropPath: "/backdrop.jpg",
  status: "Returning Series",
  originalLanguage: "en",
  popularity: 99.0,
  numberOfSeasons: 3,
  numberOfEpisodes: 24,
  firstAirDate: "2022-06-23",
  lastAirDate: null,
  inProduction: 1,
  networks: JSON.stringify([{ id: 10, name: "FX", logo_path: "/fx.png" }]),
  seasons: JSON.stringify([
    { season_number: 1, episode_count: 8, air_date: "2022-06-23", name: "Season 1" },
    { season_number: 2, episode_count: 10, air_date: "2023-06-22", name: "Season 2" },
  ]),
  syncedAt: 0,
}

const TEMPLATE_DIR = "/config/templates/local/MyTemplate"

describe("buildTemplateContext — engine vars", () => {
  it("always includes engine vars", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: "/tmp/logo.png",
    })
    expect(ctx.logoPath).toBe("/tmp/logo.png")
    expect(ctx.posterWidth).toBe(1000)
    expect(ctx.posterHeight).toBe(1500)
    expect(ctx.templateResources).toBe("/config/templates/local/MyTemplate/resources")
    expect(ctx.hasLogo).toBe(true)
  })

  it("hasLogo is false when logoPath is null", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: null,
    })
    expect(ctx.hasLogo).toBe(false)
    expect(ctx.logoPath).toBeNull()
  })
})

describe("buildTemplateContext — no match", () => {
  it("returns null/false/[] for all metadata vars when no mediaItem and no collection", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: null,
    })
    expect(ctx.title).toBeNull()
    expect(ctx.isTv).toBe(false)
    expect(ctx.isMovie).toBe(false)
    expect(ctx.isCollection).toBe(false)
    expect(ctx.genreList).toEqual([])
    expect(ctx.genre1).toBeNull()
    expect(ctx.networkName).toBeNull()
    expect(ctx.seasonList).toEqual([])
    expect(ctx.voteAverageRounded).toBeNull()
    expect(ctx.isSeason).toBe(false)
    expect(ctx.collectionMemberCount).toBeNull()
  })
})

describe("buildTemplateContext — PlexCollection", () => {
  const COLLECTION: PlexCollection = {
    id: "col1",
    folderId: "f1",
    title: "Marvel Collection",
    plexRatingKey: "42",
    summary: null,
    tmdbId: null,
    tmdbPosterPath: null,
    matchedAt: 0,
  }

  it("sets isCollection=true and title from collection", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: COLLECTION,
      logoPath: null,
      collectionMemberCount: 10,
    })
    expect(ctx.isCollection).toBe(true)
    expect(ctx.title).toBe("Marvel Collection")
    expect(ctx.isTv).toBe(false)
    expect(ctx.isMovie).toBe(false)
    expect(ctx.collectionMemberCount).toBe(10)
  })
})

describe("buildTemplateContext — MediaItem (tv)", () => {
  it("parses genreList, genre1, genre2 from genres JSON", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.genreList).toEqual(["Drama", "Comedy"])
    expect(ctx.genre1).toBe("Drama")
    expect(ctx.genre2).toBe("Comedy")
  })

  it("parses networkName from networks JSON", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.networkName).toBe("FX")
  })

  it("parses seasonList from seasons JSON", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.seasonList).toEqual([
      { seasonNumber: 1, name: "Season 1", episodeCount: 8 },
      { seasonNumber: 2, name: "Season 2", episodeCount: 10 },
    ])
  })

  it("sets isTv=true, isMovie=false for tv mediaType", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.isTv).toBe(true)
    expect(ctx.isMovie).toBe(false)
  })

  it("converts inProduction integer to boolean", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.inProduction).toBe(true)
    expect(ctx.isInProduction).toBe(true)
    expect(ctx.isReturning).toBe(true)
    expect(ctx.isEnded).toBe(false)
  })

  it("computes voteAverageRounded to 1 decimal", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: { ...BASE_ITEM, voteAverage: 8.75 },
      collection: null,
      logoPath: null,
    })
    expect(ctx.voteAverageRounded).toBe(8.8)
  })

  it("sets seasonCount and episodeCount aliases", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.seasonCount).toBe(3)
    expect(ctx.episodeCount).toBe(24)
  })

  it("resolves seasonName and isSeason when seasonNumber provided", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
      seasonNumber: 2,
    })
    expect(ctx.isSeason).toBe(true)
    expect(ctx.seasonNumber).toBe(2)
    expect(ctx.seasonName).toBe("Season 2")
    expect(ctx.seasonEpisodeCount).toBe(10)
  })

  it("isSeason=false and seasonName=null when no seasonNumber", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    expect(ctx.isSeason).toBe(false)
    expect(ctx.seasonNumber).toBeNull()
    expect(ctx.seasonName).toBeNull()
  })

  it("handles null genres and networks gracefully", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: { ...BASE_ITEM, genres: null, networks: null },
      collection: null,
      logoPath: null,
    })
    expect(ctx.genreList).toEqual([])
    expect(ctx.genre1).toBeNull()
    expect(ctx.networkName).toBeNull()
  })

  it("sets isEnded=true and isReturning=false for status Ended", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: { ...BASE_ITEM, status: "Ended" },
      collection: null,
      logoPath: null,
    })
    expect(ctx.isEnded).toBe(true)
    expect(ctx.isReturning).toBe(false)
  })

  it("sets isCanceled=true for status Canceled", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: { ...BASE_ITEM, status: "Canceled" },
      collection: null,
      logoPath: null,
    })
    expect(ctx.isCanceled).toBe(true)
  })
})

describe("buildTemplateContext — MediaItem (movie)", () => {
  it("sets isMovie=true for movie mediaType", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: { ...BASE_ITEM, mediaType: "movie" },
      collection: null,
      logoPath: null,
    })
    expect(ctx.isMovie).toBe(true)
    expect(ctx.isTv).toBe(false)
  })
})
