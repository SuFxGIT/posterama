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
    .mockReturnValueOnce(makeFluentQuery([]) as any) // matchRows
    .mockReturnValueOnce(makeFluentQuery([]) as any) // collectionRows
}

async function callGet(folderId = "f1") {
  return GET({} as Request, { params: Promise.resolve({ id: folderId }) })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getAssetFolderById).mockReturnValue(FOLDER as any)
  vi.mocked(parseDirectoryTitle).mockReturnValue({
    strategy: "search",
    title: "Mock Title",
    year: 2000,
  } as any)
})

describe("GET /api/asset-folders/[id]/posters — race-condition paths", () => {
  it("silently drops a directory when inner readdir throws (ENOENT)", async () => {
    setupEmptyDb()
    vi.mocked(readdir)
      .mockResolvedValueOnce([
        makeDirent("dir-a"),
        makeDirent("dir-b"),
        makeDirent("dir-c"),
      ] as any) // outer readdir
      .mockRejectedValueOnce(Object.assign(new Error("ENOENT"), { code: "ENOENT" })) // dir-a vanishes
      .mockResolvedValueOnce(["poster.jpg"] as any) // dir-b
      .mockResolvedValueOnce(["poster.jpg"] as any) // dir-c
    vi.mocked(stat)
      .mockResolvedValueOnce({ mtimeMs: 1000 } as any) // dir-b
      .mockResolvedValueOnce({ mtimeMs: 2000 } as any) // dir-c

    const res = await callGet()
    const data = (res as any)._data

    expect((res as any)._status).toBe(200)
    expect(data).toHaveLength(2)
    expect(data.map((d: { dirTitle: string }) => d.dirTitle)).toEqual(["dir-b", "dir-c"])
  })

  it("silently drops a directory when stat throws (ENOENT)", async () => {
    setupEmptyDb()
    vi.mocked(readdir)
      .mockResolvedValueOnce([makeDirent("dir-x"), makeDirent("dir-y")] as any) // outer
      .mockResolvedValueOnce(["poster.jpg"] as any) // dir-x
      .mockResolvedValueOnce(["poster.jpg"] as any) // dir-y
    vi.mocked(stat)
      .mockRejectedValueOnce(Object.assign(new Error("ENOENT"), { code: "ENOENT" })) // dir-x vanishes
      .mockResolvedValueOnce({ mtimeMs: 1000 } as any) // dir-y

    const res = await callGet()
    const data = (res as any)._data

    expect((res as any)._status).toBe(200)
    expect(data).toHaveLength(1)
    expect(data[0].dirTitle).toBe("dir-y")
  })

  it("returns all directories sorted by dirTitle (happy path)", async () => {
    setupEmptyDb()
    // Intentionally reversed order so the sort is exercised
    vi.mocked(readdir)
      .mockResolvedValueOnce([makeDirent("Zorro (2001)"), makeDirent("Alien (1979)")] as any)
      .mockResolvedValueOnce(["poster.jpg"] as any) // Zorro
      .mockResolvedValueOnce(["poster.jpg"] as any) // Alien
    vi.mocked(stat)
      .mockResolvedValueOnce({ mtimeMs: 1000 } as any) // Zorro
      .mockResolvedValueOnce({ mtimeMs: 2000 } as any) // Alien

    const res = await callGet()
    const data = (res as any)._data

    expect((res as any)._status).toBe(200)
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
      .mockResolvedValueOnce([makeDirent("With Poster (2000)"), makeDirent("No Poster (2001)")] as any) // outer
      .mockResolvedValueOnce(["poster.jpg"] as any) // With Poster — has poster
      .mockResolvedValueOnce(["fanart.jpg", "backdrop.jpg"] as any) // No Poster — no poster filenames
    vi.mocked(stat)
      .mockResolvedValueOnce({ mtimeMs: 1000 } as any) // With Poster — stat on poster file
      .mockResolvedValueOnce({ mtimeMs: 2000 } as any) // No Poster — stat on directory

    const res = await callGet()
    const data = (res as any)._data

    expect((res as any)._status).toBe(200)
    expect(data).toHaveLength(2)

    const withPoster = data.find((d: { dirTitle: string }) => d.dirTitle === "With Poster (2000)")
    const noPoster = data.find((d: { dirTitle: string }) => d.dirTitle === "No Poster (2001)")

    expect(withPoster.hasPoster).toBe(true)
    expect(noPoster.hasPoster).toBe(false)
    // stat is called twice — once per directory (on file or dir respectively)
    expect(vi.mocked(stat)).toHaveBeenCalledTimes(2)
    // for the no-poster directory, stat is called on the directory path itself
    expect(vi.mocked(stat)).toHaveBeenCalledWith("/media/movies/No Poster (2001)")
  })
})
