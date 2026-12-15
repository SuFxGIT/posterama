import { vi } from "vitest"

// vi.mock is automatically hoisted by vitest before imports, so this correctly
// intercepts the cache import inside lib/tmdb.ts. The factory returns null for
// every cacheGet call so each test hits the fetch path.
vi.mock("@/lib/cache", () => ({
  cacheGet: () => null,
  cacheSet: () => {},
}))

import { findBestCollectionMatch, getCollectionDetails } from "@/lib/tmdb"

function mockFetch(results: { id: number; name: string; overview: string; poster_path: string | null }[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ results }),
    })
  )
}

describe("findBestCollectionMatch", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("returns tmdbId and posterPath when title matches exactly", async () => {
    mockFetch([{ id: 1, name: "Avengers Collection", overview: "", poster_path: "/abc.jpg" }])
    const result = await findBestCollectionMatch("Avengers Collection", "test-key")
    expect(result).toEqual({ tmdbId: 1, tmdbPosterPath: "/abc.jpg" })
  })

  it("matches after stripping punctuation and collapsing whitespace", async () => {
    mockFetch([{ id: 42, name: "The Dark Knight Collection", overview: "", poster_path: "/dk.jpg" }])
    // Query title has a colon; TMDB result title does not. cleanTitle normalises both.
    const result = await findBestCollectionMatch("The Dark Knight: Collection", "test-key")
    expect(result).toEqual({ tmdbId: 42, tmdbPosterPath: "/dk.jpg" })
  })

  it("matches a Plex name without the 'Collection' suffix TMDB uses", async () => {
    mockFetch([
      { id: 7, name: "Harry Potter Spin-off Collection", overview: "", poster_path: null },
      { id: 1241, name: "Harry Potter Collection", overview: "", poster_path: "/hp.jpg" },
    ])
    const result = await findBestCollectionMatch("Harry Potter", "test-key")
    expect(result).toEqual({ tmdbId: 1241, tmdbPosterPath: "/hp.jpg" })
  })

  it("prefers an exact name over the suffixed one", async () => {
    mockFetch([
      { id: 2, name: "Alien Collection", overview: "", poster_path: null },
      { id: 3, name: "Alien", overview: "", poster_path: null },
    ])
    const result = await findBestCollectionMatch("Alien", "test-key")
    expect(result?.tmdbId).toBe(3)
  })

  it("returns null when no result title matches", async () => {
    mockFetch([{ id: 1, name: "Iron Man Collection", overview: "", poster_path: null }])
    const result = await findBestCollectionMatch("Avengers Collection", "test-key")
    expect(result).toBeNull()
  })

  it("returns null when TMDB returns an empty results array", async () => {
    mockFetch([])
    const result = await findBestCollectionMatch("Avengers Collection", "test-key")
    expect(result).toBeNull()
  })

  it("returns null and does not throw when fetch rejects", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network error")))
    const result = await findBestCollectionMatch("Avengers Collection", "test-key")
    expect(result).toBeNull()
  })
})

describe("getCollectionDetails", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("returns tmdbPosterPath from TMDB response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 10, poster_path: "/poster.jpg" }),
    }))
    const result = await getCollectionDetails(10, "test-key")
    expect(result).toEqual({ tmdbPosterPath: "/poster.jpg", name: null, overview: null, parts: [] })
  })

  it("returns null tmdbPosterPath when poster_path is absent", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 10 }),
    }))
    const result = await getCollectionDetails(10, "test-key")
    expect(result).toEqual({ tmdbPosterPath: null, name: null, overview: null, parts: [] })
  })

  it("throws TmdbUpstreamError on non-OK response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404 }))
    await expect(getCollectionDetails(10, "test-key")).rejects.toThrow("TMDB returned HTTP 404")
  })

  it("returns name, overview, and parts with year parsing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 10,
        poster_path: "/collection.jpg",
        name: "Avengers Collection",
        overview: "A collection of Avengers films.",
        parts: [
          { id: 24428, title: "The Avengers", release_date: "2012-05-04" },
          { id: 99861, title: "Avengers: Age of Ultron", release_date: "2015-05-01" },
          { id: 99862, title: "No Date Film", release_date: "" },
        ],
      }),
    }))
    const result = await getCollectionDetails(10, "test-key")
    expect(result).toEqual({
      tmdbPosterPath: "/collection.jpg",
      name: "Avengers Collection",
      overview: "A collection of Avengers films.",
      parts: [
        { id: 24428, title: "The Avengers", year: 2012 },
        { id: 99861, title: "Avengers: Age of Ultron", year: 2015 },
        { id: 99862, title: "No Date Film", year: null },
      ],
    })
  })
})
