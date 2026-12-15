// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("fs", () => ({
  readdirSync: vi.fn(),
  existsSync: vi.fn(),
  unlinkSync: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(),
    insert: vi.fn(),
    delete: vi.fn(),
    update: vi.fn(),
    transaction: vi.fn(),
  },
  getAssetFolderById: vi.fn(),
  getSettings: vi.fn(),
}))

vi.mock("@/lib/schema", () => ({
  posterMatches: {},
  mediaItems: {},
  seasonPosterStates: {},
  plexCollections: {},
  collectionMembers: {},
  parsePlexKeys: (raw: string | null | undefined) => (raw ? raw.split(",") : []),
}))

vi.mock("@/lib/tmdb", () => ({
  TmdbConfigError: class TmdbConfigError extends Error {
    constructor() { super("TMDB API key not configured") }
  },
  TmdbUpstreamError: class TmdbUpstreamError extends Error {
    constructor(public readonly status: number) { super(`TMDB ${status}`) }
  },
  getMovieDetails: vi.fn(),
  getTvDetails: vi.fn(),
  getCollectionDetails: vi.fn(),
}))

vi.mock("@/lib/plex", () => ({
  fetchPlexCollectionMembers: vi.fn(),
  fetchPlexCollections: vi.fn(),
}))

vi.mock("@/lib/plex-collection-sync", () => ({
  replaceCollectionMembersInTx: vi.fn(),
  sanitizeDirName: (t: string) => t,
}))

vi.mock("@/lib/api-utils", () => ({
  sanitizeTitlePath: vi.fn(),
}))

vi.mock("@/lib/thumbnails", () => ({
  thumbCachePath: vi.fn(),
  seasonFileRe: vi.fn((n: number) => new RegExp(`^Season0*${n}\\.`, "i")),
}))

vi.mock("@/lib/sync", () => ({
  upsertMediaItem: vi.fn(),
  upsertSeasonPosterStates: vi.fn(),
}))

import { readdirSync, existsSync, unlinkSync } from "fs"
import { db, getAssetFolderById, getSettings } from "@/lib/db"
import { getMovieDetails, getTvDetails, getCollectionDetails } from "@/lib/tmdb"
import { fetchPlexCollectionMembers, fetchPlexCollections } from "@/lib/plex"
import { replaceCollectionMembersInTx } from "@/lib/plex-collection-sync"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { thumbCachePath } from "@/lib/thumbnails"
import { upsertMediaItem, upsertSeasonPosterStates } from "@/lib/sync"
import { refreshCardData } from "@/lib/media-refresh"

const FOLDER = { id: "f1", path: "/media/Library", type: "movie" as const }
const SETTINGS = { tmdbApiKey: "key123" }
const DECODED = "Breaking Bad (2008)"
const TITLE_DIR = "/media/Library/Breaking Bad (2008)"
const RAW_TITLE = "Breaking%20Bad%20%282008%29"

/** Helper: make db.select().from().where().get() return value. */
function mockSelect(returnValue: unknown) {
  const get = vi.fn().mockReturnValue(returnValue)
  const where = vi.fn().mockReturnValue({ get })
  const from = vi.fn().mockReturnValue({ where })
  vi.mocked(db.select).mockReturnValueOnce({ from } as unknown as ReturnType<typeof db.select>)
}

/**
 * Helper: make db.transaction() call its callback synchronously with a
 * mock tx object. Returns the list of rows passed to tx.insert().values().
 */
function mockTransaction() {
  const insertedRows: unknown[] = []
  vi.mocked(db.transaction).mockImplementation((fn: (tx: unknown) => unknown) => {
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

function mockUpdate() {
  const run = vi.fn()
  const where = vi.fn().mockReturnValue({ run })
  const set = vi.fn().mockReturnValue({ where })
  vi.mocked(db.update).mockReturnValueOnce({ set } as unknown as ReturnType<typeof db.update>)
  return { set, where, run }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getAssetFolderById).mockReturnValue(FOLDER as ReturnType<typeof getAssetFolderById>)
  vi.mocked(getSettings).mockReturnValue(SETTINGS as ReturnType<typeof getSettings>)
  vi.mocked(sanitizeTitlePath).mockReturnValue({
    ok: true,
    decodedTitle: DECODED,
    titleDir: TITLE_DIR,
  })
  vi.mocked(existsSync).mockReturnValue(false) // no cached thumb by default
  vi.mocked(thumbCachePath).mockReturnValue("/config/thumbs/f1_aabbccddee001122.webp")
})

describe("refreshCardData", () => {
  it("matched movie: mediaItems upserted, thumb deleted, posterMatches not touched", async () => {
    vi.mocked(existsSync).mockReturnValue(true) // thumb exists
    vi.mocked(readdirSync).mockReturnValue(["poster.jpg"] as unknown as ReturnType<typeof readdirSync>)
    const match = { tmdbId: 603, mediaType: "movie", folderId: "f1", title: DECODED }
    mockSelect(undefined) // collection lookup → not a collection
    mockSelect(match)
    const movieDetails = { tmdbId: 603, mediaType: "movie", title: "The Matrix", genres: "[]", seasons: null }
    vi.mocked(getMovieDetails).mockResolvedValue(movieDetails as Awaited<ReturnType<typeof getMovieDetails>>)
    mockTransaction()

    await refreshCardData("f1", RAW_TITLE)

    // Thumb deleted using the shared helper
    expect(thumbCachePath).toHaveBeenCalledWith("f1", DECODED)
    expect(unlinkSync).toHaveBeenCalledWith("/config/thumbs/f1_aabbccddee001122.webp")
    // TMDB fetched
    expect(getMovieDetails).toHaveBeenCalledWith(603, "key123", false)
    expect(getTvDetails).not.toHaveBeenCalled()
    // mediaItems upserted via shared helper
    expect(upsertMediaItem).toHaveBeenCalledWith(expect.objectContaining({ tmdbId: 603 }))
    // posterMatches not modified
    expect(db.delete).not.toHaveBeenCalled()
  })

  it("matched TV with seasons: upsertSeasonPosterStates called with folderId, title, fileList, seasons", async () => {
    vi.mocked(readdirSync).mockReturnValue(["poster.jpg", "Season1.jpg", "Season3.png"] as unknown as ReturnType<typeof readdirSync>)
    const match = { tmdbId: 1396, mediaType: "tv", folderId: "f1", title: DECODED }
    mockSelect(undefined) // collection lookup → not a collection
    mockSelect(match)
    const tvDetails = {
      tmdbId: 1396, mediaType: "tv", title: "Breaking Bad", genres: "[]",
      seasons: JSON.stringify([
        { season_number: 1 }, { season_number: 2 },
        { season_number: 3 }, { season_number: 4 },
      ]),
    }
    vi.mocked(getTvDetails).mockResolvedValue(tvDetails as Awaited<ReturnType<typeof getTvDetails>>)

    await refreshCardData("f1", RAW_TITLE)

    expect(upsertMediaItem).toHaveBeenCalledWith(expect.objectContaining({ tmdbId: 1396 }))
    expect(upsertSeasonPosterStates).toHaveBeenCalledWith(
      "f1",
      DECODED,
      ["poster.jpg", "Season1.jpg", "Season3.png"],
      tvDetails.seasons,
    )
  })

  it("unmatched card: no TMDB call, no mediaItems upsert, season rows only for files that exist", async () => {
    vi.mocked(readdirSync).mockReturnValue(["Season2.jpg", "Season5.png"] as unknown as ReturnType<typeof readdirSync>)
    mockSelect(undefined) // collection lookup → not a collection
    mockSelect(undefined) // no match
    const insertedRows = mockTransaction()

    await refreshCardData("f1", RAW_TITLE)

    expect(getMovieDetails).not.toHaveBeenCalled()
    expect(getTvDetails).not.toHaveBeenCalled()
    expect(upsertMediaItem).not.toHaveBeenCalled()
    expect(insertedRows).toHaveLength(2)
    expect(insertedRows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ seasonNumber: 2, hasPoster: true }),
        expect.objectContaining({ seasonNumber: 5, hasPoster: true }),
      ])
    )
  })

  it("missing poster file: completes without error, no season rows", async () => {
    vi.mocked(readdirSync).mockReturnValue(["nfo.xml"] as unknown as ReturnType<typeof readdirSync>) // no poster, no season files
    mockSelect(undefined) // collection lookup → not a collection
    mockSelect(undefined)
    const insertedRows = mockTransaction()

    await expect(refreshCardData("f1", RAW_TITLE)).resolves.toBeUndefined()
    expect(insertedRows).toHaveLength(0)
  })

  it("ENOENT (dir deleted): stale season rows purged, cached thumb deleted, resolves without error", async () => {
    vi.mocked(existsSync).mockReturnValue(true) // thumb exists
    vi.mocked(readdirSync).mockImplementation(() => {
      const err = Object.assign(new Error("ENOENT"), { code: "ENOENT" })
      throw err
    })
    mockSelect(undefined) // collection lookup → not a collection
    mockSelect(undefined)
    const insertedRows = mockTransaction()

    await expect(refreshCardData("f1", RAW_TITLE)).resolves.toBeUndefined()
    // Thumb deleted even when dir is gone
    expect(unlinkSync).toHaveBeenCalledWith("/config/thumbs/f1_aabbccddee001122.webp")
    // Transaction ran (to purge stale rows) with zero inserts
    expect(db.transaction).toHaveBeenCalled()
    expect(insertedRows).toHaveLength(0)
  })

  it("unknown folder: throws NOT_FOUND", async () => {
    vi.mocked(getAssetFolderById).mockReturnValue(undefined)

    await expect(refreshCardData("missing", RAW_TITLE)).rejects.toThrow("NOT_FOUND")
  })

  it("path traversal: throws INVALID_PATH with correct status", async () => {
    vi.mocked(sanitizeTitlePath).mockReturnValue({ ok: false, status: 403 })

    const err = await refreshCardData("f1", "../../../etc/passwd").catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.message).toBe("INVALID_PATH")
    expect((err as Error & { status: number }).status).toBe(403)
  })

  it("bypassCache: true forwards bypassCache to getMovieDetails", async () => {
    vi.mocked(readdirSync).mockReturnValue(["poster.jpg"] as unknown as ReturnType<typeof readdirSync>)
    const match = { tmdbId: 603, mediaType: "movie", folderId: "f1", title: DECODED }
    mockSelect(undefined) // collection lookup → not a collection
    mockSelect(match)
    const movieDetails = { tmdbId: 603, mediaType: "movie", title: "The Matrix", genres: "[]", seasons: null }
    vi.mocked(getMovieDetails).mockResolvedValue(movieDetails as Awaited<ReturnType<typeof getMovieDetails>>)
    mockTransaction()

    await refreshCardData("f1", RAW_TITLE, true)

    expect(getMovieDetails).toHaveBeenCalledWith(603, "key123", true)
  })

  it("bypassCache: true forwards bypassCache to getTvDetails", async () => {
    vi.mocked(readdirSync).mockReturnValue(["poster.jpg", "Season1.jpg"] as unknown as ReturnType<typeof readdirSync>)
    const match = { tmdbId: 1396, mediaType: "tv", folderId: "f1", title: DECODED }
    mockSelect(undefined) // collection lookup → not a collection
    mockSelect(match)
    const tvDetails = { tmdbId: 1396, mediaType: "tv", title: "Breaking Bad", genres: "[]", seasons: "[]" }
    vi.mocked(getTvDetails).mockResolvedValue(tvDetails as Awaited<ReturnType<typeof getTvDetails>>)

    await refreshCardData("f1", RAW_TITLE, true)

    expect(getTvDetails).toHaveBeenCalledWith(1396, "key123", true)
  })
})

describe("refreshCardData — collection branch", () => {
  const COLLECTION_ROW = {
    id: "col1",
    folderId: "f1",
    title: DECODED,
    plexRatingKey: "plex123",
    tmdbId: 456,
    tmdbPosterPath: "/old.jpg",
    matchedAt: 0,
  }

  beforeEach(() => {
    vi.mocked(readdirSync).mockReturnValue([])
    vi.mocked(getSettings).mockReturnValue({
      ...SETTINGS,
      plexUrl: "http://plex",
      plexToken: "tok",
    } as ReturnType<typeof getSettings>)
  })

  it("fetches members, calls replaceCollectionMembersInTx, fetches TMDB poster, returns early", async () => {
    const members = [{ title: "Film A", tmdbId: 1, mediaType: "movie" as const }, { title: "Film B", tmdbId: 2, mediaType: "movie" as const }]
    mockSelect(COLLECTION_ROW)
    vi.mocked(fetchPlexCollectionMembers).mockResolvedValue(members)
    mockTransaction()
    vi.mocked(getCollectionDetails).mockResolvedValue({ tmdbPosterPath: "/new.jpg", name: "Test Collection", overview: "An overview.", parts: [] })
    mockUpdate()

    await refreshCardData("f1", RAW_TITLE)

    expect(fetchPlexCollectionMembers).toHaveBeenCalledWith("http://plex", "tok", "plex123")
    expect(replaceCollectionMembersInTx).toHaveBeenCalledWith(expect.anything(), "col1", members)
    expect(getCollectionDetails).toHaveBeenCalledWith(456, "key123", false)
    expect(db.update).toHaveBeenCalled()
    expect(getMovieDetails).not.toHaveBeenCalled()
    expect(getTvDetails).not.toHaveBeenCalled()
  })

  it("finds a rebuilt collection by name when its old ratingKey 404s, and keeps the new key", async () => {
    const members = [{ title: "Film A", tmdbId: 1, mediaType: "movie" as const }]
    mockSelect(COLLECTION_ROW)
    vi.mocked(getAssetFolderById).mockReturnValue({ id: "f1", plexLibraryKeys: "1,2" } as ReturnType<typeof getAssetFolderById>)
    vi.mocked(fetchPlexCollectionMembers)
      .mockRejectedValueOnce(new Error("Plex returned HTTP 404 for collection plex123 children"))
      .mockResolvedValueOnce(members)
    vi.mocked(fetchPlexCollections)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ title: DECODED, ratingKey: "plex999", summary: null, thumbUrl: "" }])
    mockTransaction()
    vi.mocked(getCollectionDetails).mockResolvedValue({ tmdbPosterPath: "/new.jpg", name: "Test Collection", overview: "", parts: [] })
    const keyUpdate = mockUpdate() // new ratingKey
    mockUpdate() // TMDB poster path

    await refreshCardData("f1", RAW_TITLE)

    expect(keyUpdate.set).toHaveBeenCalledWith({ plexRatingKey: "plex999" })
    expect(fetchPlexCollectionMembers).toHaveBeenLastCalledWith("http://plex", "tok", "plex999")
    expect(replaceCollectionMembersInTx).toHaveBeenCalledWith(expect.anything(), "col1", members)
    expect(getCollectionDetails).toHaveBeenCalled()
  })

  it("doesn't fail the refresh when Plex can't find the collection at all", async () => {
    mockSelect(COLLECTION_ROW)
    vi.mocked(getAssetFolderById).mockReturnValue({ id: "f1", plexLibraryKeys: "1" } as ReturnType<typeof getAssetFolderById>)
    vi.mocked(fetchPlexCollectionMembers).mockRejectedValueOnce(new Error("Plex returned HTTP 404 for collection plex123 children"))
    vi.mocked(fetchPlexCollections).mockResolvedValueOnce([])
    vi.mocked(getCollectionDetails).mockResolvedValue({ tmdbPosterPath: "/new.jpg", name: "Test Collection", overview: "", parts: [] })
    mockUpdate()

    await expect(refreshCardData("f1", RAW_TITLE)).resolves.toBeUndefined()
    expect(replaceCollectionMembersInTx).not.toHaveBeenCalled()
    expect(getCollectionDetails).toHaveBeenCalled()
  })

  it("skips member fetch when plexRatingKey is absent", async () => {
    mockSelect({ ...COLLECTION_ROW, plexRatingKey: null })
    vi.mocked(getCollectionDetails).mockResolvedValue({ tmdbPosterPath: "/new.jpg", name: "Test Collection", overview: "An overview.", parts: [] })
    mockUpdate()

    await refreshCardData("f1", RAW_TITLE)

    expect(fetchPlexCollectionMembers).not.toHaveBeenCalled()
    expect(replaceCollectionMembersInTx).not.toHaveBeenCalled()
    expect(getCollectionDetails).toHaveBeenCalledWith(456, "key123", false)
  })

  it("skips member fetch when Plex is not configured in settings", async () => {
    vi.mocked(getSettings).mockReturnValue(SETTINGS as ReturnType<typeof getSettings>)
    mockSelect(COLLECTION_ROW)
    vi.mocked(getCollectionDetails).mockResolvedValue({ tmdbPosterPath: "/new.jpg", name: "Test Collection", overview: "An overview.", parts: [] })
    mockUpdate()

    await refreshCardData("f1", RAW_TITLE)

    expect(fetchPlexCollectionMembers).not.toHaveBeenCalled()
    expect(getCollectionDetails).toHaveBeenCalledWith(456, "key123", false)
  })

  it("skips TMDB fetch when tmdbId is absent", async () => {
    const members = [{ title: "Film A", tmdbId: 1, mediaType: "movie" as const }]
    mockSelect({ ...COLLECTION_ROW, tmdbId: null })
    vi.mocked(fetchPlexCollectionMembers).mockResolvedValue(members)
    mockTransaction()

    await refreshCardData("f1", RAW_TITLE)

    expect(getCollectionDetails).not.toHaveBeenCalled()
    expect(db.update).not.toHaveBeenCalled()
    expect(fetchPlexCollectionMembers).toHaveBeenCalled()
  })

  it("resolves without error", async () => {
    mockSelect(COLLECTION_ROW)
    vi.mocked(fetchPlexCollectionMembers).mockResolvedValue([])
    mockTransaction()
    vi.mocked(getCollectionDetails).mockResolvedValue({ tmdbPosterPath: null, name: null, overview: null, parts: [] })
    mockUpdate()

    await expect(refreshCardData("f1", RAW_TITLE)).resolves.toBeUndefined()
    expect(getMovieDetails).not.toHaveBeenCalled()
  })

  it("bypassCache: true forwards bypassCache to getCollectionDetails", async () => {
    mockSelect(COLLECTION_ROW)
    vi.mocked(getCollectionDetails).mockResolvedValue({ tmdbPosterPath: "/new.jpg", name: "Test Collection", overview: "An overview.", parts: [] })
    mockUpdate()

    await refreshCardData("f1", RAW_TITLE, true)

    expect(getCollectionDetails).toHaveBeenCalledWith(456, "key123", true)
  })
})
