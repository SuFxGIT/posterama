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

describe("buildTemplateContext — fallbackMediaType", () => {
  it("applies fallbackMediaType when no mediaItem and no collection", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: null,
      fallbackMediaType: "tv",
    })
    expect(ctx.isTv).toBe(true)
    expect(ctx.isMovie).toBe(false)
    expect(ctx.mediaType).toBe("tv")
  })

  it("applies fallbackMediaType=movie when no mediaItem and no collection", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: null,
      fallbackMediaType: "movie",
    })
    expect(ctx.isTv).toBe(false)
    expect(ctx.isMovie).toBe(true)
    expect(ctx.mediaType).toBe("movie")
  })

  it("does NOT apply fallbackMediaType when mediaItem is present", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM, // mediaType: "tv"
      collection: null,
      logoPath: null,
      fallbackMediaType: "movie", // should be ignored
    })
    expect(ctx.isTv).toBe(true)
    expect(ctx.isMovie).toBe(false)
    expect(ctx.mediaType).toBe("tv")
  })

  it("does NOT apply fallbackMediaType when collection is present", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: COLLECTION,
      logoPath: null,
      fallbackMediaType: "movie", // should be ignored
    })
    expect(ctx.isCollection).toBe(true)
    expect(ctx.isMovie).toBe(false)
    expect(ctx.isTv).toBe(false)
  })

  it("does nothing when fallbackMediaType is null", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: null,
      fallbackMediaType: null,
    })
    expect(ctx.isTv).toBe(false)
    expect(ctx.isMovie).toBe(false)
    expect(ctx.mediaType).toBeNull()
  })

  it("does nothing when fallbackMediaType is undefined", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: null,
    })
    expect(ctx.isTv).toBe(false)
    expect(ctx.isMovie).toBe(false)
  })
})

describe("buildTemplateContext — metadataOverrides", () => {
  it("patches title on nullMetadata path", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: null,
      metadataOverrides: { title: "Custom Title" },
    })
    expect(ctx.title).toBe("Custom Title")
  })

  it("patches title on mediaItem path", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
      metadataOverrides: { title: "Override Title" },
    })
    expect(ctx.title).toBe("Override Title")
  })

  it("patches title on collection path", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: COLLECTION,
      logoPath: null,
      metadataOverrides: { title: "My Collection" },
    })
    expect(ctx.title).toBe("My Collection")
  })

  it("patches status and updates derived booleans", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM, // status: "Returning Series"
      collection: null,
      logoPath: null,
      metadataOverrides: { status: "Ended" },
    })
    expect(ctx.status).toBe("Ended")
    expect(ctx.isEnded).toBe(true)
    expect(ctx.isReturning).toBe(false)
    expect(ctx.isCanceled).toBe(false)
  })

  it("patches genre1 alone and rebuilds genreList using existing genre2", () => {
    // BASE_ITEM has genre1="Drama", genre2="Comedy"
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
      metadataOverrides: { genre1: "Action" },
    })
    expect(ctx.genre1).toBe("Action")
    expect(ctx.genre2).toBe("Comedy")
    expect(ctx.genreList).toEqual(["Action", "Comedy"])
  })

  it("patches genre2 alone and rebuilds genreList using existing genre1", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
      metadataOverrides: { genre2: "Thriller" },
    })
    expect(ctx.genre1).toBe("Drama")
    expect(ctx.genre2).toBe("Thriller")
    expect(ctx.genreList).toEqual(["Drama", "Thriller"])
  })

  it("sets isSeason=true when seasonNumber override provided", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: null,
      metadataOverrides: { seasonNumber: 3 },
    })
    expect(ctx.isSeason).toBe(true)
    expect(ctx.seasonNumber).toBe(3)
  })

  it("sets isSeason=true when seasonNumber override is 0 (specials)", () => {
    const ctx = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: null,
      collection: null,
      logoPath: null,
      metadataOverrides: { seasonNumber: 0 },
    })
    expect(ctx.isSeason).toBe(true)
    expect(ctx.seasonNumber).toBe(0)
  })

  it("does not modify context when metadataOverrides is undefined", () => {
    const ctx1 = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
    })
    const ctx2 = buildTemplateContext({
      templateDir: TEMPLATE_DIR,
      mediaItem: BASE_ITEM,
      collection: null,
      logoPath: null,
      metadataOverrides: undefined,
    })
    expect(ctx1.title).toBe(ctx2.title)
    expect(ctx1.genre1).toBe(ctx2.genre1)
    expect(ctx1.isSeason).toBe(ctx2.isSeason)
  })
})

describe("buildTemplateContext — seasonLabel", () => {
  it("says Season N from the number, whatever TMDB named the season", () => {
    const item = { ...BASE_ITEM, seasons: JSON.stringify([{ season_number: 2, episode_count: 10, air_date: "2023-06-22", name: "The Swamp Arc" }]) }
    const ctx = buildTemplateContext({ templateDir: TEMPLATE_DIR, mediaItem: item, collection: null, logoPath: null, seasonNumber: 2 })
    expect(ctx.seasonName).toBe("The Swamp Arc")
    expect(ctx.seasonLabel).toBe("Season 2")
  })
  it("says Specials for season 0 and null off a season", () => {
    expect(buildTemplateContext({ templateDir: TEMPLATE_DIR, mediaItem: BASE_ITEM, collection: null, logoPath: null, seasonNumber: 0 }).seasonLabel).toBe("Specials")
    expect(buildTemplateContext({ templateDir: TEMPLATE_DIR, mediaItem: BASE_ITEM, collection: null, logoPath: null }).seasonLabel).toBeNull()
  })
  it("keeps a season poster a season poster without a TMDB match", () => {
    const ctx = buildTemplateContext({ templateDir: TEMPLATE_DIR, mediaItem: null, collection: null, logoPath: null, seasonNumber: 3, fallbackMediaType: "tv" })
    expect(ctx.isSeason).toBe(true)
    expect(ctx.seasonLabel).toBe("Season 3")
  })
  it("follows a season number override and takes a typed label", () => {
    const base = { templateDir: TEMPLATE_DIR, mediaItem: BASE_ITEM, collection: null, logoPath: null, seasonNumber: 1 }
    expect(buildTemplateContext({ ...base, metadataOverrides: { seasonNumber: 4 } }).seasonLabel).toBe("Season 4")
    expect(buildTemplateContext({ ...base, metadataOverrides: { seasonLabel: "Final Season" } }).seasonLabel).toBe("Final Season")
  })
})

describe("buildTemplateContext — seasonLabelWords and title lines", () => {
  const base = { templateDir: TEMPLATE_DIR, collection: null, logoPath: null }
  it("spells the season out", () => {
    expect(buildTemplateContext({ ...base, mediaItem: BASE_ITEM, seasonNumber: 2 }).seasonLabelWords).toBe("Season Two")
    expect(buildTemplateContext({ ...base, mediaItem: BASE_ITEM, seasonNumber: 21 }).seasonLabelWords).toBe("Season Twenty-One")
    expect(buildTemplateContext({ ...base, mediaItem: BASE_ITEM, seasonNumber: 0 }).seasonLabelWords).toBe("Specials")
  })
  it("splits a long title, keeps a short one whole", () => {
    const long = buildTemplateContext({ ...base, mediaItem: { ...BASE_ITEM, title: "Swept from the Sea" } })
    expect([long.titleLine1, long.titleLine2]).toEqual(["Swept", "from the Sea"])
    const short = buildTemplateContext({ ...base, mediaItem: BASE_ITEM })
    expect([short.titleLine1, short.titleLine2]).toEqual(["The Bear", ""])
  })
})
