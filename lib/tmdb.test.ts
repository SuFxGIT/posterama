import { vi } from "vitest"

// vi.mock is automatically hoisted by vitest before imports, so this correctly
// intercepts the cache import inside lib/tmdb.ts. The factory returns null for
// every cacheGet call so each test hits the fetch path.
vi.mock("@/lib/cache", () => ({
  cacheGet: () => null,
  cacheSet: () => {},
}))

import { findBestCollectionMatch } from "@/lib/tmdb"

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
