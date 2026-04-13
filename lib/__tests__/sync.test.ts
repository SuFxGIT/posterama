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

import { readdirSync } from "fs"
import { db, getAssetFolderById, getSettings } from "@/lib/db"
import { parsePlexKeys } from "@/lib/schema"
import { fetchPlexTmdbMap } from "@/lib/plex"
import { logger } from "@/lib/logger"
import { syncFolder, syncAllFolders } from "@/lib/sync"

const FOLDER = { id: "f1", path: "/media/movies", type: "movie", plexLibraryKeys: '["1"]' }
const SETTINGS = { tmdbApiKey: "key123", plexUrl: "http://plex:32400", plexToken: "tok" }

function mockSelect(returnValue: unknown) {
  const all = vi.fn().mockReturnValue(returnValue)
  const where = vi.fn().mockReturnValue({ all, get: vi.fn().mockReturnValue(returnValue) })
  const from = vi.fn().mockReturnValue({ where, all })
  vi.mocked(db.select).mockReturnValueOnce({ from } as any)
  return { from, where, all }
}

function mockDelete() {
  const run = vi.fn().mockReturnValue({ changes: 5 })
  const where = vi.fn().mockReturnValue({ run })
  vi.mocked(db.delete).mockReturnValue({ where } as any)
  return { where, run }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getSettings).mockReturnValue(SETTINGS as any)
  vi.mocked(getAssetFolderById).mockReturnValue(FOLDER as any)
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
    ] as any)
    const del = mockDelete()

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
    ] as any)
    const del = mockDelete()

    await syncFolder("f1", false)

    expect(del.where).not.toHaveBeenCalled()
  })

  it("does NOT delete non-manual rows when disk returns empty (safety guard for unmounted volumes)", async () => {
    const existingRows = [
      { title: "Some Movie", matchSource: "search" },
    ]
    mockSelect(existingRows)
    mockSelect([]) // second db.select: plexCollections
    vi.mocked(readdirSync).mockReturnValue([] as any)
    const del = mockDelete()

    await syncFolder("f1", false)

    expect(del.where).not.toHaveBeenCalled()
  })
})

describe("syncAllFolders — destructive mode", () => {
  beforeEach(() => {
    // Folder list returns empty so the pre-pass and main loop don't run
    mockSelect([]) // db.select for folders list
    vi.mocked(readdirSync).mockReturnValue([] as any)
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
