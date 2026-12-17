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

vi.mock("fs", () => ({
  readdirSync: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: { select: vi.fn() },
  getAssetFolderById: vi.fn(),
  getSettings: vi.fn(),
}))

vi.mock("@/lib/schema", () => ({
  collectionMembers: {},
  mediaItems: {},
  plexCollections: {},
  posterMatches: {},
  seasonPosterStates: {},
}))

vi.mock("@/lib/tmdb", () => ({
  getCollectionDetails: vi.fn(),
}))

vi.mock("@/lib/api-utils", () => ({
  sanitizeTitlePath: vi.fn(),
}))

vi.mock("@/lib/collection-logos", () => ({
  findCollectionLogo: vi.fn(),
}))

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}))

// NOTE: @/lib/posters is intentionally NOT mocked. The route uses an inline /^Season(\d+)\./i
// regex (not SEASON_FILE_RE) for the disk scan — but posters.ts is pure TypeScript constants
// with no heavy deps, so importing it in the node env would be safe anyway.

import { readdirSync } from "fs"
import { db, getAssetFolderById } from "@/lib/db"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { findCollectionLogo } from "@/lib/collection-logos"
import { GET } from "../route"

const FOLDER = { id: "f1", path: "/media/tv", label: "TV", type: "tv" }
const TITLE = "Breaking Bad (2008)"
const TITLE_DIR = "/media/tv/Breaking Bad (2008)"

type SelectResult = ReturnType<typeof db.select>
// readdirSync is overloaded; the mocks return plain file names.
type DirEntries = ReturnType<typeof readdirSync>

type InfoBody = { seasons: Array<{ seasonNumber: number; hasPoster: boolean; tmdbVerified: boolean }> }

// NextResponse.json is mocked above to return { _data, _status }.
function unwrap<T = unknown>(res: unknown) {
  return res as { _data: T; _status: number }
}

// Builds a mock that supports the fluent Drizzle query builder pattern:
// db.select().from(...).where(...).orderBy(...).get()  or  .all()
function makeChain(getResult: unknown = null, allResult: unknown[] = []) {
  const get = vi.fn().mockReturnValue(getResult)
  const all = vi.fn().mockReturnValue(allResult)
  const orderBy = vi.fn().mockReturnValue({ get, all })
  const where = vi.fn().mockReturnValue({ get, all, orderBy })
  const from = vi.fn().mockReturnValue({ where, get, all, orderBy })
  return { from }
}

async function callGet() {
  return GET({} as Request, {
    params: Promise.resolve({ id: "f1", title: encodeURIComponent(TITLE) }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getAssetFolderById).mockReturnValue(FOLDER as unknown as ReturnType<typeof getAssetFolderById>)
  vi.mocked(sanitizeTitlePath).mockReturnValue({
    ok: true,
    decodedTitle: TITLE,
    titleDir: TITLE_DIR,
  })
  // Default DB setup: no posterMatch, no plexCollection, no seasonRows
  vi.mocked(db.select)
    .mockReturnValueOnce(makeChain(null, []) as unknown as SelectResult)  // posterMatches → null
    .mockReturnValueOnce(makeChain(null, []) as unknown as SelectResult)  // plexCollections → null
    .mockReturnValueOnce(makeChain(null, []) as unknown as SelectResult)  // seasonPosterStates → []
  vi.mocked(readdirSync).mockReturnValue([] as unknown as DirEntries)
})

describe("GET /api/asset-folders/[id]/posters/[title]/info — season detection", () => {
  it("DB seasons have tmdbVerified: true", async () => {
    vi.mocked(db.select)
      .mockReset()
      .mockReturnValueOnce(makeChain(null, []) as unknown as SelectResult)  // posterMatches
      .mockReturnValueOnce(makeChain(null, []) as unknown as SelectResult)  // plexCollections
      .mockReturnValueOnce(makeChain(null, [            // seasonPosterStates
        { seasonNumber: 1, hasPoster: true },
        { seasonNumber: 2, hasPoster: false },
      ]) as unknown as SelectResult)
    vi.mocked(readdirSync).mockReturnValue([] as unknown as DirEntries)

    const res = await callGet()
    const seasons = unwrap<InfoBody>(res)._data.seasons

    expect(seasons).toHaveLength(2)
    expect(seasons[0]).toMatchObject({ seasonNumber: 1, hasPoster: true, tmdbVerified: true })
    expect(seasons[1]).toMatchObject({ seasonNumber: 2, hasPoster: false, tmdbVerified: true })
  })

  it("disk-only season has tmdbVerified: false and hasPoster: true", async () => {
    vi.mocked(readdirSync).mockReturnValue(["Season3.jpg", "poster.jpg"] as unknown as DirEntries)

    const res = await callGet()
    const seasons = unwrap<InfoBody>(res)._data.seasons

    expect(seasons).toHaveLength(1)
    expect(seasons[0]).toMatchObject({
      seasonNumber: 3,
      name: null,
      hasPoster: true,
      tmdbVerified: false,
    })
  })

  it("disk season matching a DB season is deduplicated — DB row wins", async () => {
    vi.mocked(db.select)
      .mockReset()
      .mockReturnValueOnce(makeChain(null, []) as unknown as SelectResult)
      .mockReturnValueOnce(makeChain(null, []) as unknown as SelectResult)
      .mockReturnValueOnce(makeChain(null, [
        { seasonNumber: 1, hasPoster: true },
      ]) as unknown as SelectResult)
    vi.mocked(readdirSync).mockReturnValue(["Season1.jpg"] as unknown as DirEntries)

    const res = await callGet()
    const seasons = unwrap<InfoBody>(res)._data.seasons

    expect(seasons).toHaveLength(1)
    expect(seasons[0]).toMatchObject({ seasonNumber: 1, tmdbVerified: true })
  })

  it("readdirSync errors are swallowed — response is still 200 with empty seasons", async () => {
    vi.mocked(readdirSync).mockImplementation(() => {
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" })
    })

    const res = await callGet()

    expect(unwrap(res)._status).toBe(200)
    expect(unwrap<InfoBody>(res)._data.seasons).toHaveLength(0)
  })

  it("mixed DB and disk seasons are sorted by seasonNumber ascending", async () => {
    vi.mocked(db.select)
      .mockReset()
      .mockReturnValueOnce(makeChain(null, []) as unknown as SelectResult)
      .mockReturnValueOnce(makeChain(null, []) as unknown as SelectResult)
      .mockReturnValueOnce(makeChain(null, [
        { seasonNumber: 3, hasPoster: true },
      ]) as unknown as SelectResult)
    vi.mocked(readdirSync).mockReturnValue(["Season1.jpg"] as unknown as DirEntries)

    const res = await callGet()
    const seasons = unwrap<InfoBody>(res)._data.seasons

    expect(seasons).toHaveLength(2)
    expect(seasons[0].seasonNumber).toBe(1)
    expect(seasons[1].seasonNumber).toBe(3)
  })
})

describe("GET …/info — collection logo", () => {
  type CollectionBody = { collection: { hasLogo: boolean } | null }
  const COLLECTION = { id: "c1", tmdbId: null, title: "Daily Trending", summary: null }

  function mockDb(match: unknown) {
    vi.mocked(db.select).mockReset()
    vi.mocked(db.select)
      .mockReturnValueOnce(makeChain(match, []) as unknown as SelectResult)        // posterMatches
      .mockReturnValueOnce(makeChain(COLLECTION, []) as unknown as SelectResult)   // plexCollections
    if (match) vi.mocked(db.select).mockReturnValueOnce(makeChain(null, []) as unknown as SelectResult) // mediaItems
    vi.mocked(db.select)
      .mockReturnValueOnce(makeChain(null, []) as unknown as SelectResult)         // seasonPosterStates
      .mockReturnValueOnce(makeChain(null, []) as unknown as SelectResult)         // collectionMembers
  }

  it("hasLogo is true when the collection has its own logo file", async () => {
    mockDb(null)
    vi.mocked(findCollectionLogo).mockReturnValue("/logos/Daily Trending.png")

    const body = unwrap<CollectionBody>(await callGet())._data
    expect(body.collection?.hasLogo).toBe(true)
    expect(findCollectionLogo).toHaveBeenCalledWith("Daily Trending")
  })

  it("hasLogo is false without a logo file", async () => {
    mockDb(null)
    vi.mocked(findCollectionLogo).mockReturnValue(null)

    expect(unwrap<CollectionBody>(await callGet())._data.collection?.hasLogo).toBe(false)
  })

  it("hasLogo is false when the title is matched to media (the preview renders it as media)", async () => {
    mockDb({ tmdbId: 1, mediaType: "movie", matchSource: "auto", matchedAt: 0 })
    vi.mocked(findCollectionLogo).mockReturnValue("/logos/Daily Trending.png")

    expect(unwrap<CollectionBody>(await callGet())._data.collection?.hasLogo).toBe(false)
  })
})
