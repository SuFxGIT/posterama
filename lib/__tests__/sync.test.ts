// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("fs", () => ({
  readdirSync: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(),
    delete: vi.fn(),
    insert: vi.fn(),
    transaction: vi.fn(),
  },
  getAssetFolderById: vi.fn(),
  getSettings: vi.fn(),
}))

vi.mock("@/lib/schema", () => ({
  assetFolders: {},
  posterMatches: {},
  mediaItems: {},
  parsePlexKeys: vi.fn(),
  plexCollections: {},
  seasonPosterStates: {},
}))

vi.mock("@/lib/plex", () => ({
  fetchPlexTmdbMap: vi.fn(),
}))

vi.mock("@/lib/tmdb", () => ({
  TmdbConfigError: class TmdbConfigError extends Error {},
  searchMovies: vi.fn(),
  searchTv: vi.fn(),
  getMovieDetails: vi.fn(),
  getTvDetails: vi.fn(),
  findBestCollectionMatch: vi.fn(),
  findByImdbId: vi.fn(),
}))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock("@/lib/folder-stats", () => ({
  refreshFolderStats: vi.fn(),
}))

vi.mock("@/lib/utils", () => ({
  parseDirectoryTitle: vi.fn(),
}))

vi.mock("@/lib/thumbnails", () => ({
  seasonFileRe: vi.fn((n: number) => new RegExp(`^Season0*${n}\.`, "i")),
}))

import { readdirSync } from "fs"
import { db, getAssetFolderById, getSettings } from "@/lib/db"
import { parsePlexKeys } from "@/lib/schema"
import { fetchPlexTmdbMap } from "@/lib/plex"
import { logger } from "@/lib/logger"
import { syncFolder, syncAllFolders, upsertSeasonPosterStates } from "@/lib/sync"

const FOLDER = { id: "f1", path: "/media/movies", type: "movie", plexLibraryKeys: '["1"]' }
const SETTINGS = { tmdbApiKey: "key123", plexUrl: "http://plex:32400", plexToken: "tok" }
// readdirSync is overloaded; the mocked entries are partial Dirents or plain names.
type DirEntries = ReturnType<typeof readdirSync>

function mockSelect(returnValue: unknown) {
  const all = vi.fn().mockReturnValue(returnValue)
  const where = vi.fn().mockReturnValue({ all, get: vi.fn().mockReturnValue(returnValue) })
  const from = vi.fn().mockReturnValue({ where, all })
  vi.mocked(db.select).mockReturnValueOnce({ from } as unknown as ReturnType<typeof db.select>)
  return { from, where, all }
}

function mockDelete() {
  const run = vi.fn().mockReturnValue({ changes: 5 })
  const where = vi.fn().mockReturnValue({ run })
  vi.mocked(db.delete).mockReturnValue({ where } as unknown as ReturnType<typeof db.delete>)
  return { where, run }
}

function mockTransaction() {
  const insertedRows: unknown[] = []
  vi.mocked(db.transaction).mockImplementationOnce((fn: (tx: unknown) => unknown) => {
    const txRun = vi.fn()
    const txInsert = vi.fn().mockImplementation(() => ({
      values: vi.fn().mockImplementation((row) => {
        insertedRows.push(row)
        return { run: txRun }
      }),
    }))
    const txDelete = vi.fn().mockReturnValue({
      where: vi.fn().mockReturnValue({ run: txRun }),
    })
    fn({ insert: txInsert, delete: txDelete })
  })
  return insertedRows
}

function mockSelectJoin(returnValue: unknown) {
  const all = vi.fn().mockReturnValue(returnValue)
  const where = vi.fn().mockReturnValue({ all })
  const innerJoin = vi.fn().mockReturnValue({ where })
  const from = vi.fn().mockReturnValue({ innerJoin })
  vi.mocked(db.select).mockReturnValueOnce({ from } as unknown as ReturnType<typeof db.select>)
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getSettings).mockReturnValue(SETTINGS as unknown as ReturnType<typeof getSettings>)
  vi.mocked(getAssetFolderById).mockReturnValue(FOLDER as unknown as ReturnType<typeof getAssetFolderById>)
  vi.mocked(parsePlexKeys).mockReturnValue(["1"])
  vi.mocked(fetchPlexTmdbMap).mockResolvedValue({})
})

describe("syncFolder — orphan pruning", () => {
  it("deletes non-manual DB rows whose dir is not on disk", async () => {
    // existingRows has two matched titles; only "Present Movie" exists on disk
    const existingRows = [
      { title: "Present Movie", matchSource: "plex" },
      { title: "Gone Movie",    matchSource: "search" },
    ]
    mockSelect(existingRows)
    mockSelect([]) // second db.select: plexCollections — always called by syncFolder
    vi.mocked(readdirSync).mockReturnValue([
      { name: "Present Movie", isDirectory: () => true },
    ] as unknown as DirEntries)
    const del = mockDelete()
    mockSelectJoin([]) // season pass: no matched TV titles (movie folder)

    await syncFolder("f1", false)

    expect(del.where).toHaveBeenCalled()
    expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "sync_orphans_pruned", folderId: "f1", count: 1 })
    )
  })

  it("does NOT delete manual rows even if their dir is missing from disk", async () => {
    const existingRows = [
      { title: "Manual Movie", matchSource: "manual" },
      { title: "Present Movie", matchSource: "plex" },
    ]
    mockSelect(existingRows)
    mockSelect([]) // second db.select: plexCollections — always called by syncFolder
    vi.mocked(readdirSync).mockReturnValue([
      { name: "Present Movie", isDirectory: () => true },
    ] as unknown as DirEntries)
    const del = mockDelete()
    mockSelectJoin([]) // season pass: no matched TV titles (movie folder)

    await syncFolder("f1", false)

    expect(del.where).not.toHaveBeenCalled()
  })

  it("does NOT delete non-manual rows when disk returns empty (safety guard for unmounted volumes)", async () => {
    const existingRows = [
      { title: "Some Movie", matchSource: "search" },
    ]
    mockSelect(existingRows)
    mockSelect([]) // second db.select: plexCollections
    vi.mocked(readdirSync).mockReturnValue([] as unknown as DirEntries)
    const del = mockDelete()
    mockSelectJoin([]) // season pass: no matched TV titles (movie folder)

    await syncFolder("f1", false)

    expect(del.where).not.toHaveBeenCalled()
  })
})

describe("syncAllFolders — destructive mode", () => {
  beforeEach(() => {
    // Folder list returns empty so the pre-pass and main loop don't run
    mockSelect([]) // db.select for folders list
    vi.mocked(readdirSync).mockReturnValue([] as unknown as DirEntries)
  })

  it("deletes all non-manual rows upfront when force=true", async () => {
    const del = mockDelete()
    await syncAllFolders(true)
    expect(del.where).toHaveBeenCalled()
    expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "library_resync_destructive" })
    )
  })

  it("does NOT delete any rows when force=false", async () => {
    const del = mockDelete()
    await syncAllFolders(false)
    expect(del.where).not.toHaveBeenCalled()
  })
})

describe("upsertSeasonPosterStates", () => {
  it("inserts one row per TMDB season with correct hasPoster based on fileList", () => {
    const insertedRows = mockTransaction()
    const fileList = ["Season1.jpg", "Season3.png"]
    const seasons = JSON.stringify([
      { season_number: 1 },
      { season_number: 2 },
      { season_number: 3 },
    ])

    upsertSeasonPosterStates("f1", "Breaking Bad (2008)", fileList, seasons)

    expect(db.transaction).toHaveBeenCalled()
    expect(insertedRows).toHaveLength(3)
    expect(insertedRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ folderId: "f1", dirTitle: "Breaking Bad (2008)", seasonNumber: 1, hasPoster: true }),
        expect.objectContaining({ seasonNumber: 2, hasPoster: false }),
        expect.objectContaining({ seasonNumber: 3, hasPoster: true }),
      ])
    )
  })

  it("inserts zero rows for empty seasons JSON", () => {
    const insertedRows = mockTransaction()

    upsertSeasonPosterStates("f1", "Breaking Bad (2008)", ["Season1.jpg"], "[]")

    expect(db.transaction).toHaveBeenCalled()
    expect(insertedRows).toHaveLength(0)
  })
})

describe("syncFolder — TV season pass", () => {
  it("calls upsertSeasonPosterStates for all matched TV titles after the targets loop", async () => {
    const tvFolder = { id: "f2", path: "/media/tv", type: "tv", label: "TV", plexLibraryKeys: "[]" }
    vi.mocked(getAssetFolderById).mockReturnValueOnce(tvFolder as unknown as ReturnType<typeof getAssetFolderById>)
    vi.mocked(parsePlexKeys).mockReturnValueOnce([]) // no plex libraries — skip plexMap fetch

    vi.mocked(readdirSync)
      .mockReturnValueOnce([{ name: "Breaking Bad (2008)", isDirectory: () => true }] as unknown as DirEntries) // allTitles
      .mockReturnValueOnce(["Season1.jpg"] as unknown as DirEntries) // fileList inside season pass loop

    // existingRows — already matched (so targets = [])
    mockSelect([{ title: "Breaking Bad (2008)", matchSource: "plex" }])
    // plexCollections
    mockSelect([])
    // tvMatches: the post-loop JOIN query
    mockSelectJoin([{ title: "Breaking Bad (2008)", seasons: JSON.stringify([{ season_number: 1 }]) }])

    const insertedRows = mockTransaction()

    await syncFolder("f2", false)

    expect(db.transaction).toHaveBeenCalled()
    expect(insertedRows).toHaveLength(1)
    expect(insertedRows[0]).toMatchObject({
      folderId: "f2",
      dirTitle: "Breaking Bad (2008)",
      seasonNumber: 1,
      hasPoster: true,
    })
  })

  it("skips titles with null seasons", async () => {
    const tvFolder = { id: "f2", path: "/media/tv", type: "tv", label: "TV", plexLibraryKeys: "[]" }
    vi.mocked(getAssetFolderById).mockReturnValueOnce(tvFolder as unknown as ReturnType<typeof getAssetFolderById>)
    vi.mocked(parsePlexKeys).mockReturnValueOnce([])
    vi.mocked(readdirSync).mockReturnValueOnce([] as unknown as DirEntries) // allTitles

    mockSelect([]) // existingRows
    mockSelect([]) // plexCollections
    mockSelectJoin([{ title: "Some Show (2020)", seasons: null }]) // tvMatches

    await syncFolder("f2", false)

    expect(db.transaction).not.toHaveBeenCalled()
  })
})
