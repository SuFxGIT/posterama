// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("next/server", () => ({
  NextResponse: {
    json: vi.fn((data: unknown, init?: { status?: number }) => ({
      _data: data,
      _status: init?.status ?? 200,
    })),
  },
}))

vi.mock("fs/promises", () => ({
  readdir: vi.fn(),
  stat: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(),
  },
  getAssetFolderById: vi.fn(),
}))

vi.mock("@/lib/schema", () => ({
  mediaItems: {},
  posterMatches: {},
  plexCollections: {},
  collectionMembers: {},
}))

vi.mock("@/lib/posters", () => ({
  POSTER_FILENAMES: ["poster.jpg", "poster.jpeg", "poster.png", "poster.webp"],
}))

vi.mock("@/lib/utils", () => ({
  parseDirectoryTitle: vi.fn(),
}))

import { readdir, stat } from "fs/promises"
import { db, getAssetFolderById } from "@/lib/db"
import { parseDirectoryTitle } from "@/lib/utils"
import { GET } from "../route"

const FOLDER = { id: "f1", path: "/media/movies" }

// readdir/stat are overloaded; the mocks return partial Dirents, plain names and partial Stats.
type DirListing = Awaited<ReturnType<typeof readdir>>
type Stats = Awaited<ReturnType<typeof stat>>

type PosterEntry = { dirTitle: string; hasPoster: boolean; thumbUrl: string | null }

// NextResponse.json is mocked above to return { _data, _status }.
function unwrap<T = unknown>(res: unknown) {
  return res as { _data: T; _status: number }
}

function makeDirent(name: string) {
  return { name, isDirectory: () => true }
}

function makeFluentQuery(rows: unknown[]) {
  const all = vi.fn().mockReturnValue(rows)
  const where = vi.fn().mockReturnValue({ all })
  const innerJoin = vi.fn().mockReturnValue({ where, all })
  const from = vi.fn().mockReturnValue({ where, innerJoin, all })
  return { from }
}

function setupEmptyDb() {
  vi.mocked(db.select)
    .mockReturnValueOnce(makeFluentQuery([]) as unknown as ReturnType<typeof db.select>) // matchRows
    .mockReturnValueOnce(makeFluentQuery([]) as unknown as ReturnType<typeof db.select>) // collectionRows
    .mockReturnValueOnce(makeFluentQuery([]) as unknown as ReturnType<typeof db.select>) // collection members
}

async function callGet(folderId = "f1") {
  return GET({} as Request, { params: Promise.resolve({ id: folderId }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getAssetFolderById).mockReturnValue(FOLDER as unknown as ReturnType<typeof getAssetFolderById>)
  vi.mocked(parseDirectoryTitle).mockReturnValue({
    strategy: "search",
    title: "Mock Title",
    year: 2000,
  })
})

describe("GET /api/asset-folders/[id]/posters — race-condition paths", () => {
  it("silently drops a directory when inner readdir throws (ENOENT)", async () => {
    setupEmptyDb()
    vi.mocked(readdir)
      .mockResolvedValueOnce([
        makeDirent("dir-a"),
        makeDirent("dir-b"),
        makeDirent("dir-c"),
      ] as unknown as DirListing) // outer readdir
      .mockRejectedValueOnce(Object.assign(new Error("ENOENT"), { code: "ENOENT" })) // dir-a vanishes
      .mockResolvedValueOnce(["poster.jpg"] as unknown as DirListing) // dir-b
      .mockResolvedValueOnce(["poster.jpg"] as unknown as DirListing) // dir-c
    vi.mocked(stat)
      .mockResolvedValueOnce({ mtimeMs: 1000 } as unknown as Stats) // dir-b
      .mockResolvedValueOnce({ mtimeMs: 2000 } as unknown as Stats) // dir-c

    const res = await callGet()
    const data = unwrap<PosterEntry[]>(res)._data

    expect(unwrap(res)._status).toBe(200)
    expect(data).toHaveLength(2)
    expect(data.map((d: { dirTitle: string }) => d.dirTitle)).toEqual(["dir-b", "dir-c"])
  })

  it("silently drops a directory when stat throws (ENOENT)", async () => {
    setupEmptyDb()
    vi.mocked(readdir)
      .mockResolvedValueOnce([makeDirent("dir-x"), makeDirent("dir-y")] as unknown as DirListing) // outer
      .mockResolvedValueOnce(["poster.jpg"] as unknown as DirListing) // dir-x
      .mockResolvedValueOnce(["poster.jpg"] as unknown as DirListing) // dir-y
    vi.mocked(stat)
      .mockRejectedValueOnce(Object.assign(new Error("ENOENT"), { code: "ENOENT" })) // dir-x vanishes
      .mockResolvedValueOnce({ mtimeMs: 1000 } as unknown as Stats) // dir-y

    const res = await callGet()
    const data = unwrap<PosterEntry[]>(res)._data

    expect(unwrap(res)._status).toBe(200)
    expect(data).toHaveLength(1)
    expect(data[0].dirTitle).toBe("dir-y")
  })

  it("returns all directories sorted by dirTitle (happy path)", async () => {
    setupEmptyDb()
    // Intentionally reversed order so the sort is exercised
    vi.mocked(readdir)
      .mockResolvedValueOnce([makeDirent("Zorro (2001)"), makeDirent("Alien (1979)")] as unknown as DirListing)
      .mockResolvedValueOnce(["poster.jpg"] as unknown as DirListing) // Zorro
      .mockResolvedValueOnce(["poster.jpg"] as unknown as DirListing) // Alien
    vi.mocked(stat)
      .mockResolvedValueOnce({ mtimeMs: 1000 } as unknown as Stats) // Zorro
      .mockResolvedValueOnce({ mtimeMs: 2000 } as unknown as Stats) // Alien

    const res = await callGet()
    const data = unwrap<PosterEntry[]>(res)._data

    expect(unwrap(res)._status).toBe(200)
    expect(data).toHaveLength(2)
    expect(data[0].dirTitle).toBe("Alien (1979)")
    expect(data[1].dirTitle).toBe("Zorro (2001)")
    expect(data[0].hasPoster).toBe(true)
    expect(data[1].hasPoster).toBe(true)
    expect(data[0].thumbUrl).toContain("?v=2000")
    expect(data[1].thumbUrl).toContain("?v=1000")
  })

  it("returns hasPoster false and stats the directory when no poster file exists", async () => {
    setupEmptyDb()
    vi.mocked(readdir)
      .mockResolvedValueOnce([makeDirent("With Poster (2000)"), makeDirent("No Poster (2001)")] as unknown as DirListing) // outer
      .mockResolvedValueOnce(["poster.jpg"] as unknown as DirListing) // With Poster — has poster
      .mockResolvedValueOnce(["fanart.jpg", "backdrop.jpg"] as unknown as DirListing) // No Poster — no poster filenames
    vi.mocked(stat)
      .mockResolvedValueOnce({ mtimeMs: 1000 } as unknown as Stats) // With Poster — stat on poster file
      .mockResolvedValueOnce({ mtimeMs: 2000 } as unknown as Stats) // No Poster — stat on directory

    const res = await callGet()
    const data = unwrap<PosterEntry[]>(res)._data

    expect(unwrap(res)._status).toBe(200)
    expect(data).toHaveLength(2)

    const withPoster = data.find((d: { dirTitle: string }) => d.dirTitle === "With Poster (2000)")
    const noPoster = data.find((d: { dirTitle: string }) => d.dirTitle === "No Poster (2001)")

    expect(withPoster?.hasPoster).toBe(true)
    expect(noPoster?.hasPoster).toBe(false)
    // stat is called twice — once per directory (on file or dir respectively)
    expect(vi.mocked(stat)).toHaveBeenCalledTimes(2)
    // for the no-poster directory, stat is called on the directory path itself
    expect(vi.mocked(stat)).toHaveBeenCalledWith("/media/movies/No Poster (2001)")
  })
})

describe("GET /api/asset-folders/[id]/posters — collection membership", () => {
  it("flags titles whose TMDB match belongs to one of the folder's collections", async () => {
    const q = (rows: unknown[]) => makeFluentQuery(rows) as unknown as ReturnType<typeof db.select>
    vi.mocked(db.select)
      .mockReturnValueOnce(q([]))                                            // matchRows
      .mockReturnValueOnce(q([{ title: "Alien" }]))                          // collectionRows
      .mockReturnValueOnce(q([
        { tmdbId: 348, type: "movie", collection: "Alien" },
        { tmdbId: 7, type: null, collection: "Alien" },
        { tmdbId: 949, type: "movie", collection: "Collectionless" },     // Kometa's leftovers: not a collection
        { tmdbId: 1400940, type: "movie", collection: "Daily Trending" },  // a chart list...
        { tmdbId: 1400940, type: "movie", collection: "Collectionless" },  // ...but in no franchise collection
      ]))                                                                    // members
      .mockReturnValueOnce(q([
        { title: "Alien (1979)", tmdbId: 348, type: "movie" },               // member
        { title: "Heat (1995)", tmdbId: 949, type: "movie" },                // only in Collectionless
        { title: "Show (2001)", tmdbId: 348, type: "tv" },                   // same id, other kind
        { title: "Typeless (2002)", tmdbId: 7, type: "tv" },                 // member without a kind
        { title: "Clayface (2026)", tmdbId: 1400940, type: "movie" },        // trending, collectionless
      ]))
    const names = ["Alien", "Alien (1979)", "Heat (1995)", "Show (2001)", "Typeless (2002)", "Clayface (2026)"]
    vi.mocked(readdir).mockResolvedValueOnce(names.map(makeDirent) as unknown as DirListing)
    for (let i = 0; i < names.length; i++) vi.mocked(readdir).mockResolvedValueOnce(["poster.jpg"] as unknown as DirListing)
    vi.mocked(stat).mockResolvedValue({ mtimeMs: 1 } as unknown as Stats)

    const data = unwrap<{ dirTitle: string; inCollection: boolean }[]>(await callGet())._data
    expect(Object.fromEntries(data.map((p) => [p.dirTitle, p.inCollection]))).toEqual({
      "Alien": false,              // the collection itself is never "in a collection"
      "Alien (1979)": true,
      "Heat (1995)": false,
      "Show (2001)": false,
      "Typeless (2002)": true,
      "Clayface (2026)": false,    // Collectionless wins over chart lists
    })
  })
})
