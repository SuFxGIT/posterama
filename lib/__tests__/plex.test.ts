// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

import { fetchPagedItems, fetchPlexCollectionMembers, fetchPlexCollections, fetchPlexTmdbMap, fetchRecentlyAdded, plexBase, plexFetch, showDirFromFile } from "@/lib/plex"

type MockPage = { totalSize: number; Metadata: unknown[] }

function makeFetchMock(responses: { url?: RegExp; page: MockPage }[]) {
  return vi.fn().mockImplementation(async (url: string) => {
    const match = responses.find((r) => !r.url || r.url.test(url))
    const page = match?.page ?? { totalSize: 0, Metadata: [] }
    return { ok: true, json: async () => ({ MediaContainer: page }) }
  })
}

function makeSequentialFetchMock(pages: MockPage[]) {
  let call = 0
  return vi.fn().mockImplementation(async () => {
    const page = pages[call++] ?? { totalSize: 0, Metadata: [] }
    return { ok: true, json: async () => ({ MediaContainer: page }) }
  })
}

beforeEach(() => {
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// fetchPagedItems
// ---------------------------------------------------------------------------

describe("fetchPagedItems — movie", () => {
  it("sends type=1 in URL", async () => {
    const mockFetch = makeFetchMock([{ page: { totalSize: 0, Metadata: [] } }])
    vi.stubGlobal("fetch", mockFetch)

    await fetchPagedItems("http://plex", "token", "1", 0, 200, "movie")

    expect(mockFetch.mock.calls[0][0]).toContain("type=1")
  })

  it("returns dirName as parent folder of file path", async () => {
    vi.stubGlobal("fetch", makeFetchMock([{
      page: {
        totalSize: 1,
        Metadata: [{
          Guid: [{ id: "tmdb://105" }],
          Media: [{ Part: [{ file: "/media/Movies/Back to the Future (1985)/bttf.mkv" }] }],
        }],
      },
    }]))

    const { items, total } = await fetchPagedItems("http://plex", "token", "1", 0, 200, "movie")
    expect(total).toBe(1)
    expect(items).toHaveLength(1)
    expect(items[0].dirName).toBe("Back to the Future (1985)")
    expect(items[0].guids).toEqual(["tmdb://105"])
  })

  it("skips items with no file path", async () => {
    vi.stubGlobal("fetch", makeFetchMock([{
      page: { totalSize: 1, Metadata: [{ Guid: [], Media: [] }] },
    }]))

    const { items } = await fetchPagedItems("http://plex", "token", "1", 0, 200, "movie")
    expect(items).toHaveLength(0)
  })
})

describe("fetchPagedItems — tv", () => {
  it("sends type=4 in URL", async () => {
    const mockFetch = makeFetchMock([{ page: { totalSize: 0, Metadata: [] } }])
    vi.stubGlobal("fetch", mockFetch)

    await fetchPagedItems("http://plex", "token", "2", 0, 200, "tv")

    expect(mockFetch.mock.calls[0][0]).toContain("type=4")
  })

  it("returns show folder name (grandparent of episode file)", async () => {
    vi.stubGlobal("fetch", makeFetchMock([{
      page: {
        totalSize: 2,
        Metadata: [
          {
            Guid: [{ id: "tmdb://1396" }],
            Media: [{ Part: [{ file: "/media/TV/Breaking Bad (2008)/Season 1/S01E01.mkv" }] }],
          },
          {
            Guid: [{ id: "tmdb://1396" }],
            Media: [{ Part: [{ file: "/media/TV/Breaking Bad (2008)/Season 1/S01E02.mkv" }] }],
          },
        ],
      },
    }]))

    const { items, total } = await fetchPagedItems("http://plex", "token", "2", 0, 200, "tv")
    expect(total).toBe(2)
    expect(items).toHaveLength(2)
    // dedup is caller's job — both episodes return same show folder
    expect(items[0].dirName).toBe("Breaking Bad (2008)")
    expect(items[1].dirName).toBe("Breaking Bad (2008)")
  })
})

// ---------------------------------------------------------------------------
// fetchPlexTmdbMap
// ---------------------------------------------------------------------------

describe("fetchPlexTmdbMap — movie", () => {
  it("sends type=1 (via fetchPagedItems) and returns dirName→tmdbId map", async () => {
    const mockFetch = makeFetchMock([{
      page: {
        totalSize: 1,
        Metadata: [{
          Guid: [{ id: "tmdb://105" }],
          Media: [{ Part: [{ file: "/media/Movies/Back to the Future (1985)/bttf.mkv" }] }],
        }],
      },
    }])
    vi.stubGlobal("fetch", mockFetch)

    const map = await fetchPlexTmdbMap("http://plex", "token", ["1"], "movie")
    expect(map).toEqual({ "Back to the Future (1985)": 105 })
    expect(mockFetch.mock.calls[0][0]).toContain("type=1")
  })
})

describe("fetchPlexTmdbMap — tv", () => {
  it("pass 1 uses type=2, pass 2 uses type=4", async () => {
    const mockFetch = makeSequentialFetchMock([
      // pass 1: one show
      {
        totalSize: 1,
        Metadata: [{
          ratingKey: "55",
          Guid: [{ id: "tmdb://1396" }],
        }],
      },
      // pass 2: one episode for that show
      {
        totalSize: 1,
        Metadata: [{
          grandparentRatingKey: "55",
          Media: [{ Part: [{ file: "/media/TV/Breaking Bad (2008)/Season 1/S01E01.mkv" }] }],
        }],
      },
    ])
    vi.stubGlobal("fetch", mockFetch)

    const map = await fetchPlexTmdbMap("http://plex", "token", ["2"], "tv")

    expect(map).toEqual({ "Breaking Bad (2008)": 1396 })
    expect(mockFetch.mock.calls[0][0]).toContain("type=2")
    expect(mockFetch.mock.calls[1][0]).toContain("type=4")
  })

  it("exits pass 2 early once all shows are covered", async () => {
    // 2 shows, episodes grouped by grandparentRatingKey (sorted)
    const mockFetch = makeSequentialFetchMock([
      // pass 1
      {
        totalSize: 2,
        Metadata: [
          { ratingKey: "10", Guid: [{ id: "tmdb://1396" }] },
          { ratingKey: "20", Guid: [{ id: "tmdb://1399" }] },
        ],
      },
      // pass 2, page 1: one episode per show — covers both shows
      {
        totalSize: 6,  // 6 total episodes exist
        Metadata: [
          {
            grandparentRatingKey: "10",
            Media: [{ Part: [{ file: "/TV/Show A (2000)/Season 1/S01E01.mkv" }] }],
          },
          {
            grandparentRatingKey: "20",
            Media: [{ Part: [{ file: "/TV/Show B (2001)/Season 1/S01E01.mkv" }] }],
          },
        ],
      },
      // pass 2, page 2 should never be fetched
    ])
    vi.stubGlobal("fetch", mockFetch)

    const map = await fetchPlexTmdbMap("http://plex", "token", ["2"], "tv")

    expect(map).toEqual({ "Show A (2000)": 1396, "Show B (2001)": 1399 })
    // Only 2 page calls (the library-root lookup aside): pass1 page1 + pass2 page1 (no pass2 page2)
    expect(mockFetch.mock.calls.filter(([u]) => String(u).includes("/all")).length).toBe(2)
  })

  it("skips a show with no tmdb GUID but still drains it from pending set", async () => {
    const mockFetch = makeSequentialFetchMock([
      // pass 1: show with no tmdb GUID, show with tmdb GUID
      {
        totalSize: 2,
        Metadata: [
          { ratingKey: "10", Guid: [] },                       // no tmdb
          { ratingKey: "20", Guid: [{ id: "tmdb://1396" }] },
        ],
      },
      // pass 2: one episode per show
      {
        totalSize: 2,
        Metadata: [
          {
            grandparentRatingKey: "10",
            Media: [{ Part: [{ file: "/TV/No GUID Show/Season 1/S01E01.mkv" }] }],
          },
          {
            grandparentRatingKey: "20",
            Media: [{ Part: [{ file: "/TV/Breaking Bad (2008)/Season 1/S01E01.mkv" }] }],
          },
        ],
      },
    ])
    vi.stubGlobal("fetch", mockFetch)

    const map = await fetchPlexTmdbMap("http://plex", "token", ["2"], "tv")

    // Show without GUID is not in map, but early-exit still works (only 2 calls)
    expect(map).toEqual({ "Breaking Bad (2008)": 1396 })
    expect(mockFetch.mock.calls.filter(([u]) => String(u).includes("/all")).length).toBe(2)
  })
})

// ---------------------------------------------------------------------------
// fetchRecentlyAdded
// ---------------------------------------------------------------------------

describe("fetchRecentlyAdded — tv", () => {
  it("pass 1 uses type=2 with no addedAt, pass 2 uses type=4 with addedAt", async () => {
    const mockFetch = makeSequentialFetchMock([
      // pass 1: one show
      {
        totalSize: 1,
        Metadata: [{ ratingKey: "55", Guid: [{ id: "tmdb://1396" }] }],
      },
      // pass 2: one episode matching that show
      {
        totalSize: 1,
        Metadata: [{
          grandparentRatingKey: "55",
          Media: [{ Part: [{ file: "/TV/Breaking Bad (2008)/Season 1/S01E01.mkv" }] }],
        }],
      },
    ])
    vi.stubGlobal("fetch", mockFetch)

    await fetchRecentlyAdded("http://plex", "token", "1", 1700000000, "tv")

    const pass1Url: string = mockFetch.mock.calls[0][0]
    const pass2Url: string = mockFetch.mock.calls[1][0]

    // pass 1: type=2, no addedAt
    expect(pass1Url).toContain("type=2")
    expect(pass1Url).not.toContain("addedAt")

    // pass 2: type=4, with addedAt>>=
    expect(pass2Url).toContain("type=4")
    expect(pass2Url).toContain("addedAt>>=1700000000")
  })

  it("returns correct dirName and show-level TMDB GUID string", async () => {
    const mockFetch = makeSequentialFetchMock([
      {
        totalSize: 1,
        Metadata: [{ ratingKey: "55", Guid: [{ id: "tmdb://1396" }] }],
      },
      {
        totalSize: 1,
        Metadata: [{
          grandparentRatingKey: "55",
          Media: [{ Part: [{ file: "/TV/Breaking Bad (2008)/Season 1/S01E01.mkv" }] }],
        }],
      },
    ])
    vi.stubGlobal("fetch", mockFetch)

    const result = await fetchRecentlyAdded("http://plex", "token", "1", 0, "tv")

    expect(result).toHaveLength(1)
    expect(result[0].dirName).toBe("Breaking Bad (2008)")
    expect(result[0].guids).toEqual(["tmdb://1396"])
  })

  it("deduplicates multiple episodes from the same show", async () => {
    const mockFetch = makeSequentialFetchMock([
      {
        totalSize: 1,
        Metadata: [{ ratingKey: "55", Guid: [{ id: "tmdb://1396" }] }],
      },
      {
        totalSize: 2,
        Metadata: [
          {
            grandparentRatingKey: "55",
            Media: [{ Part: [{ file: "/TV/Breaking Bad (2008)/Season 1/S01E01.mkv" }] }],
          },
          {
            grandparentRatingKey: "55",
            Media: [{ Part: [{ file: "/TV/Breaking Bad (2008)/Season 1/S01E02.mkv" }] }],
          },
        ],
      },
    ])
    vi.stubGlobal("fetch", mockFetch)

    const result = await fetchRecentlyAdded("http://plex", "token", "1", 0, "tv")

    expect(result).toHaveLength(1)
    expect(result[0].dirName).toBe("Breaking Bad (2008)")
  })

  it("emits guids=[] when episode has no matching show in the ratingKey map", async () => {
    const mockFetch = makeSequentialFetchMock([
      // pass 1: no shows (or show has no TMDB GUID)
      { totalSize: 0, Metadata: [] },
      // pass 2: one episode with unknown grandparentRatingKey
      {
        totalSize: 1,
        Metadata: [{
          grandparentRatingKey: "99",
          Guid: [{ id: "tmdb://999999" }],  // episode GUID — must NOT be used
          Media: [{ Part: [{ file: "/TV/Unknown Show/Season 1/S01E01.mkv" }] }],
        }],
      },
    ])
    vi.stubGlobal("fetch", mockFetch)

    const result = await fetchRecentlyAdded("http://plex", "token", "1", 0, "tv")

    expect(result).toHaveLength(1)
    expect(result[0].dirName).toBe("Unknown Show")
    expect(result[0].guids).toEqual([])  // no episode GUID leak
  })
})

describe("fetchRecentlyAdded — movie", () => {
  it("uses type=1 and applies addedAt filter in a single pass", async () => {
    const mockFetch = makeFetchMock([{
      page: {
        totalSize: 1,
        Metadata: [{
          Guid: [{ id: "tmdb://105" }],
          Media: [{ Part: [{ file: "/Movies/Back to the Future (1985)/bttf.mkv" }] }],
        }],
      },
    }])
    vi.stubGlobal("fetch", mockFetch)

    const result = await fetchRecentlyAdded("http://plex", "token", "1", 1700000000, "movie")

    const url: string = mockFetch.mock.calls[0][0]
    expect(url).toContain("type=1")
    expect(url).toContain("addedAt>>=1700000000")
    expect(result).toHaveLength(1)
    expect(result[0].dirName).toBe("Back to the Future (1985)")
    expect(result[0].guids).toEqual(["tmdb://105"])

    // single pass — only one fetch call
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})

describe("Plex base URL with a trailing slash", () => {
  const json = (body: unknown) => ({ ok: true, json: async () => body })

  it("plexBase drops trailing slashes only", () => {
    expect(plexBase("http://plex:32400/")).toBe("http://plex:32400")
    expect(plexBase("http://plex:32400//")).toBe("http://plex:32400")
    expect(plexBase("http://plex:32400")).toBe("http://plex:32400")
  })

  it("collection members and collection lists never request '//library'", async () => {
    const mockFetch = vi.fn().mockResolvedValue(json({ MediaContainer: { totalSize: 0, Metadata: [] } }))
    vi.stubGlobal("fetch", mockFetch)
    await fetchPlexCollectionMembers("http://plex:32400/", "tok", "124314")
    await fetchPlexCollections("http://plex:32400/", "tok", "1")
    const urls = mockFetch.mock.calls.map((c) => String(c[0]))
    expect(urls).toHaveLength(2)
    expect(urls.every((u) => u.startsWith("http://plex:32400/library/"))).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Show folders read against the library root
// ---------------------------------------------------------------------------

describe("showDirFromFile", () => {
  const roots = ["/data/media/tv", "/data/media/tv 4k/"]

  it("takes the first folder under the root for the usual Show/Season/episode layout", () => {
    expect(showDirFromFile("/data/media/tv/Dexter (2006)/Season 1/S01E01.mkv", roots)).toBe("Dexter (2006)")
  })

  it("handles shows whose episodes sit straight in the show folder", () => {
    expect(showDirFromFile("/data/media/anime/Belle and Sebastian (1981)/E01.mkv", ["/data/media/anime"])).toBe("Belle and Sebastian (1981)")
  })

  it("handles episodes in release subfolders below the season folder", () => {
    expect(showDirFromFile(
      "/data/media/tv/SpongeBob SquarePants (1999)/SpongeBob SquarePants - Season 12/SpongeBob.S12E20.1080p/S12E20.mkv",
      roots,
    )).toBe("SpongeBob SquarePants (1999)")
  })

  it("does not confuse a root with another root that starts the same way", () => {
    expect(showDirFromFile("/data/media/tv 4k/Chernobyl (2019)/Season 1/E1.mkv", roots)).toBe("Chernobyl (2019)")
  })

  it("gives no show for a file straight in the root", () => {
    expect(showDirFromFile("/data/media/tv/stray.mkv", roots)).toBeNull()
  })

  it("falls back to the season folder's parent when no root is known", () => {
    expect(showDirFromFile("/TV/Breaking Bad (2008)/Season 1/S01E01.mkv", [])).toBe("Breaking Bad (2008)")
  })
})

describe("fetchRecentlyAdded — tv, library root known", () => {
  it("names flat shows and release subfolders after the show folder", async () => {
    const mockFetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/library/sections")) {
        return { ok: true, json: async () => ({ MediaContainer: { Directory: [{ key: "16", Location: [{ path: "/data/media/anime" }] }] } }) }
      }
      const page = url.includes("type=2")
        ? { totalSize: 2, Metadata: [{ ratingKey: "1", Guid: [{ id: "tmdb://10108" }] }, { ratingKey: "2", Guid: [{ id: "tmdb://387" }] }] }
        : {
            totalSize: 2,
            Metadata: [
              { grandparentRatingKey: "1", Media: [{ Part: [{ file: "/data/media/anime/Belle and Sebastian (1981)/E01.mkv" }] }] },
              { grandparentRatingKey: "2", Media: [{ Part: [{ file: "/data/media/anime/SpongeBob (1999)/Season 12/rel/S12E20.mkv" }] }] },
            ],
          }
      return { ok: true, json: async () => ({ MediaContainer: page }) }
    })
    vi.stubGlobal("fetch", mockFetch)

    const result = await fetchRecentlyAdded("http://plex", "token", "16", 0, "tv")

    expect(result.map((r) => r.dirName)).toEqual(["Belle and Sebastian (1981)", "SpongeBob (1999)"])
    expect(result[0].guids).toEqual(["tmdb://10108"])
  })
})

describe("plexFetch — a connection Plex just closed", () => {
  it("retries once when the request fails before reaching Plex", async () => {
    const ok = { ok: true, json: async () => ({}) }
    const mockFetch = vi.fn()
      .mockRejectedValueOnce(Object.assign(new TypeError("fetch failed"), { cause: new Error("other side closed") }))
      .mockResolvedValueOnce(ok)
    vi.stubGlobal("fetch", mockFetch)
    const res = await plexFetch("http://plex:32400/library/sections/5/all")
    expect(res).toBe(ok)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it("gives up after the second failure", async () => {
    const mockFetch = vi.fn().mockRejectedValue(new TypeError("fetch failed"))
    vi.stubGlobal("fetch", mockFetch)
    await expect(plexFetch("http://plex:32400/library/sections")).rejects.toThrow("fetch failed")
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it("does not retry a timeout", async () => {
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })
    const mockFetch = vi.fn().mockRejectedValue(timeout)
    vi.stubGlobal("fetch", mockFetch)
    await expect(plexFetch("http://plex:32400/library/sections")).rejects.toThrow("timeout")
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it("fetchPagedItems survives one dropped connection", async () => {
    const mockFetch = vi.fn()
      .mockRejectedValueOnce(new TypeError("fetch failed"))
      .mockResolvedValue({ ok: true, json: async () => ({ MediaContainer: { totalSize: 0, Metadata: [] } }) })
    vi.stubGlobal("fetch", mockFetch)
    await expect(fetchPagedItems("http://plex:32400", "tok", "5", 0, 200, "movie")).resolves.toBeDefined()
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })
})
