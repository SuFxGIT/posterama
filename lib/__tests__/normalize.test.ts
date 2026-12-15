// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("fs", () => ({
  copyFileSync: vi.fn(),
  existsSync: vi.fn(),
  mkdirSync: vi.fn(),
  readdirSync: vi.fn(),
  renameSync: vi.fn(),
  rmSync: vi.fn(),
  unlinkSync: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(),
    insert: vi.fn(),
    delete: vi.fn(),
    update: vi.fn(),
  },
  getSettings: vi.fn(),
}))

vi.mock("@/lib/schema", () => ({
  assetFolders: {},
  posterMatches: {},
  plexCollections: {},
  parsePlexKeys: vi.fn(),
}))

vi.mock("@/lib/plex", () => ({
  fetchPlexTmdbMap: vi.fn(),
  fetchPlexCollections: vi.fn(),
}))

vi.mock("@/lib/plex-collection-sync", () => ({
  sanitizeDirName: vi.fn((title: string) => title.replace(/\//g, "-")),
}))

vi.mock("@/lib/folder-stats", () => ({
  refreshFolderStats: vi.fn(),
}))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock("nanoid", () => ({
  nanoid: vi.fn(() => "testrunid"),
}))

vi.mock("@/lib/media-refresh", () => ({
  refreshCardData: vi.fn().mockResolvedValue(undefined),
}))

import * as fs from "fs"
import { db, getSettings } from "@/lib/db"
import { parsePlexKeys } from "@/lib/schema"
import { fetchPlexTmdbMap, fetchPlexCollections } from "@/lib/plex"
import { refreshFolderStats } from "@/lib/folder-stats"
import { logger } from "@/lib/logger"
import { normalizeFolders, _normalizeTitle, _jaroWinkler, _isSafeToNormalize, _partitionDirFiles } from "@/lib/normalize"
import { refreshCardData } from "@/lib/media-refresh"

// ---------------------------------------------------------------------------
// _normalizeTitle
// ---------------------------------------------------------------------------

describe("_normalizeTitle", () => {
  it("strips year and lowercases", () => {
    expect(_normalizeTitle("Interstellar (2014)")).toBe("interstellar")
  })

  it("strips stop words", () => {
    expect(_normalizeTitle("The Dark Knight (2008)")).toBe("darkknight")
  })

  it("strips punctuation", () => {
    expect(_normalizeTitle("Schindler's List (1993)")).toBe("schindlerslist")
  })

  it("falls back to unfiltered words when stop words would produce empty string", () => {
    expect(_normalizeTitle("The (2020)")).toBe("the")
  })

  it("handles title with no year", () => {
    expect(_normalizeTitle("Interstellar")).toBe("interstellar")
  })

  it("handles colons and other punctuation", () => {
    // "The" is a stop word and gets stripped → "amityville" + "evil" + "escapes"
    expect(_normalizeTitle("Amityville: The Evil Escapes (1989)")).toBe("amityvilleevilescapes")
  })
})

// ---------------------------------------------------------------------------
// _jaroWinkler
// ---------------------------------------------------------------------------

describe("_jaroWinkler", () => {
  it("returns 1 for identical strings", () => {
    expect(_jaroWinkler("interstellar", "interstellar")).toBe(1)
  })

  it("returns 0 for completely unrelated strings", () => {
    expect(_jaroWinkler("it", "us")).toBe(0)
  })

  it("returns high score for near-identical strings", () => {
    const score = _jaroWinkler("interstellar", "interstellarr")
    expect(score).toBeGreaterThan(0.8)
  })

  it("returns 0 for empty strings", () => {
    expect(_jaroWinkler("", "test")).toBe(0)
    expect(_jaroWinkler("test", "")).toBe(0)
    // two empty strings are identical → 1 (handled by s1===s2 early return)
    expect(_jaroWinkler("", "")).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// _isSafeToNormalize
// ---------------------------------------------------------------------------

describe("_isSafeToNormalize", () => {
  const folderId = "folder1"

  it("allows when plexMap confirms the tmdbId (Guard 1 hit)", () => {
    const plexMap = { "Interstellar (2014)": 157336 }
    expect(_isSafeToNormalize("Interstellar (2014)", "Interstellar", 157336, plexMap, folderId)).toBe(true)
  })

  it("blocks when plexMap has a different tmdbId for the current dir (Guard 1 mismatch)", () => {
    const plexMap = { "Bad Boys (1995)": 12345 }
    expect(_isSafeToNormalize("Bad Boys (1995)", "The Rock (1996)", 99999, plexMap, folderId)).toBe(false)
  })

  it("allows when plexMap absent, titles match after normalization (Guard 2 pass)", () => {
    expect(_isSafeToNormalize("Interstellar (2014)", "Interstellar", 157336, {}, folderId)).toBe(true)
  })

  it("blocks when years differ (Guard 2 year fail)", () => {
    expect(_isSafeToNormalize("Blade Runner (1982)", "The Rock (1996)", 99999, {}, folderId)).toBe(false)
  })

  it("blocks when JW similarity is below threshold (Guard 2 title fail)", () => {
    expect(_isSafeToNormalize("It (2017)", "Us (2017)", 99999, {}, folderId)).toBe(false)
  })

  it("blocks when normalized title is empty (Guard 2 empty fail)", () => {
    expect(_isSafeToNormalize("The (2020)", "A (2020)", 99999, {}, folderId)).toBe(false)
  })

  it("allows minor title differences like colons (Guard 2 similar pass)", () => {
    expect(
      _isSafeToNormalize(
        "Amityville The Evil Escapes (1989)",
        "Amityville: The Evil Escapes (1989)",
        55377,
        {},
        folderId
      )
    ).toBe(true)
  })
})

// Utility: creates a minimal Dirent-like object for readdirSync mocks
function makeDirent(name: string, isFile = true) {
  return { name, isFile: () => isFile, isDirectory: () => !isFile }
}

// readdirSync is overloaded; the mocks return partial Dirents (withFileTypes) or plain names.
type DirEntries = ReturnType<typeof fs.readdirSync>
type ReaddirOpts = { withFileTypes?: boolean } | undefined

function mockReaddir(impl: (p: fs.PathLike, opts?: ReaddirOpts) => unknown[]) {
  vi.mocked(fs.readdirSync).mockImplementation(impl as unknown as typeof fs.readdirSync)
}

// ---------------------------------------------------------------------------
// _partitionDirFiles
// ---------------------------------------------------------------------------

describe("_partitionDirFiles", () => {
  it("classifies a .jpg as an image stem", () => {
    vi.mocked(fs.readdirSync).mockReturnValue([makeDirent("poster.jpg")] as unknown as DirEntries)
    const result = _partitionDirFiles("/some/dir")
    expect(result.imageStems).toEqual(new Map([["poster", "poster.jpg"]]))
    expect(result.otherFiles).toEqual(new Set())
  })

  it("classifies a .webp as an image stem", () => {
    vi.mocked(fs.readdirSync).mockReturnValue([makeDirent("Season01.webp")] as unknown as DirEntries)
    const result = _partitionDirFiles("/some/dir")
    expect(result.imageStems).toEqual(new Map([["Season01", "Season01.webp"]]))
    expect(result.otherFiles).toEqual(new Set())
  })

  it("classifies a .json as an other file", () => {
    vi.mocked(fs.readdirSync).mockReturnValue([makeDirent("meta.json")] as unknown as DirEntries)
    const result = _partitionDirFiles("/some/dir")
    expect(result.imageStems).toEqual(new Map())
    expect(result.otherFiles).toEqual(new Set(["meta.json"]))
  })

  it("handles a mixed directory", () => {
    vi.mocked(fs.readdirSync).mockReturnValue([
      makeDirent("poster.jpg"),
      makeDirent("Season01.webp"),
      makeDirent("meta.json"),
    ] as unknown as DirEntries)
    const result = _partitionDirFiles("/some/dir")
    expect(result.imageStems).toEqual(new Map([["poster", "poster.jpg"], ["Season01", "Season01.webp"]]))
    expect(result.otherFiles).toEqual(new Set(["meta.json"]))
  })

  it("ignores subdirectory entries", () => {
    vi.mocked(fs.readdirSync).mockReturnValue([makeDirent("Season 1", false)] as unknown as DirEntries)
    const result = _partitionDirFiles("/some/dir")
    expect(result.imageStems).toEqual(new Map())
    expect(result.otherFiles).toEqual(new Set())
  })

  it("returns empty collections for an empty directory", () => {
    vi.mocked(fs.readdirSync).mockReturnValue([] as unknown as DirEntries)
    const result = _partitionDirFiles("/some/dir")
    expect(result.imageStems).toEqual(new Map())
    expect(result.otherFiles).toEqual(new Set())
  })
})

// Helper: build a fluent Drizzle mock chain ending with the given value
function mockSelect(returnValue: unknown) {
  const get = vi.fn().mockReturnValue(returnValue)
  const where = vi.fn().mockReturnValue({ get, all: vi.fn().mockReturnValue(returnValue) })
  const from = vi.fn().mockReturnValue({ where, all: vi.fn().mockReturnValue(returnValue) })
  vi.mocked(db.select).mockReturnValueOnce({ from } as unknown as ReturnType<typeof db.select>)
  return { from, where, get }
}

function mockInsert() {
  const run = vi.fn()
  const onConflictDoNothing = vi.fn().mockReturnValue({ run })
  const values = vi.fn().mockReturnValue({ run, onConflictDoNothing })
  vi.mocked(db.insert).mockReturnValueOnce({ values } as unknown as ReturnType<typeof db.insert>)
  return { values, run }
}

function mockDelete() {
  const run = vi.fn()
  const where = vi.fn().mockReturnValue({ run })
  vi.mocked(db.delete).mockReturnValue({ where } as unknown as ReturnType<typeof db.delete>)
  return { where, run }
}

function mockUpdate() {
  const run = vi.fn()
  const where = vi.fn().mockReturnValue({ run })
  const set = vi.fn().mockReturnValue({ where })
  vi.mocked(db.update).mockReturnValue({ set } as unknown as ReturnType<typeof db.update>)
  return { set, where, run }
}

const FOLDER = { id: "f1", path: "/media/movies", type: "movie", plexLibraryKeys: '["1"]' }
const SETTINGS = { plexUrl: "http://plex:32400", plexToken: "tok" }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(parsePlexKeys).mockReturnValue(["1"])
  vi.mocked(getSettings).mockReturnValue(SETTINGS as unknown as ReturnType<typeof getSettings>)
})

describe("normalizeFolders — no Plex config", () => {
  it("skips folder when plexUrl is missing", async () => {
    mockSelect([FOLDER])          // db.select call #1: assetFolders
    vi.mocked(getSettings).mockReturnValue({ plexUrl: "", plexToken: "tok" } as unknown as ReturnType<typeof getSettings>)

    const result = await normalizeFolders()
    expect(fetchPlexTmdbMap).not.toHaveBeenCalled()
    expect(result).toEqual({ renamed: 0, merged: 0, skipped: 0, conflicts: 0, pruned: 0, collectionRenamed: 0, collectionMerged: 0 })
  })

  it("skips folder when libraryKeys is empty", async () => {
    mockSelect([FOLDER])          // db.select call #1: assetFolders
    vi.mocked(parsePlexKeys).mockReturnValue([])

    const result = await normalizeFolders()
    expect(fetchPlexTmdbMap).not.toHaveBeenCalled()
    expect(result).toEqual({ renamed: 0, merged: 0, skipped: 0, conflicts: 0, pruned: 0, collectionRenamed: 0, collectionMerged: 0 })
  })
})

describe("normalizeFolders — orphan pruning", () => {
  it("MERGE pass: prunes orphaned stale dir (no disk dir), does not count as error", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Stale (2019)", tmdbId: 1, mediaType: "movie", matchSource: "search", matchedAt: 1000 },
      { folderId: "f1", title: "Canonical",    tmdbId: 1, mediaType: "movie", matchSource: "plex",   matchedAt: 2000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ Canonical: 1 })

    // Canonical exists on disk, stale dir does NOT
    vi.mocked(fs.existsSync).mockImplementation((p: fs.PathLike) => {
      if (String(p).endsWith("Canonical")) return true
      if (String(p) === "/media/movies/Stale (2019)") return false
      return false
    })
    mockDelete()

    const result = await normalizeFolders()
    expect(result.pruned).toBe(1)
    expect(result.skipped).toBe(0)
    expect(result.merged).toBe(0)
    expect(fs.rmSync).not.toHaveBeenCalled()
  })

  it("RENAME pass: prunes orphaned dir (no disk dir), does not rename or error", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Old Name (2019)", tmdbId: 42, mediaType: "movie", matchSource: "search", matchedAt: 1000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "New Name (2019)": 42 })

    // currentPath does NOT exist on disk
    vi.mocked(fs.existsSync).mockReturnValue(false)
    mockDelete()

    const result = await normalizeFolders()
    expect(result.pruned).toBe(1)
    expect(result.renamed).toBe(0)
    expect(result.skipped).toBe(0)
    expect(fs.renameSync).not.toHaveBeenCalled()
  })

  it("MERGE pass: preserves manual row even if stale disk dir is missing", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Old Manual Dir",  tmdbId: 5, mediaType: "movie", matchSource: "manual", matchedAt: 1000 },
      { folderId: "f1", title: "Canonical Dir",   tmdbId: 5, mediaType: "movie", matchSource: "plex",   matchedAt: 2000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Canonical Dir": 5 })

    // Canonical exists; stale (manual) dir does NOT exist on disk
    vi.mocked(fs.existsSync).mockImplementation((p: fs.PathLike) => {
      if (String(p).endsWith("Canonical Dir")) return true
      return false
    })
    mockDelete()

    const result = await normalizeFolders()
    expect(result.pruned).toBe(0)
    expect(result.skipped).toBe(1)
    expect(fs.rmSync).not.toHaveBeenCalled()
  })

  it("RENAME pass: preserves manual row even if current disk dir is missing", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Old Manual Name", tmdbId: 7, mediaType: "movie", matchSource: "manual", matchedAt: 1000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "New Canonical Name": 7 })

    // currentPath does NOT exist on disk
    vi.mocked(fs.existsSync).mockReturnValue(false)
    mockDelete()

    const result = await normalizeFolders()
    expect(result.pruned).toBe(0)
    expect(result.skipped).toBe(1)
    expect(fs.renameSync).not.toHaveBeenCalled()
  })
})

describe("normalizeFolders — merge pass", () => {
  it("moves poster from stale to canonical, deletes stale dir and DB row", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Ready or Not (2019)", tmdbId: 503919, mediaType: "movie", matchSource: "search", matchedAt: 1000 },
      { folderId: "f1", title: "Ready or Not",        tmdbId: 503919, mediaType: "movie", matchSource: "plex",   matchedAt: 2000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Ready or Not": 503919 })

    // Both dirs exist on disk (not orphaned)
    vi.mocked(fs.existsSync).mockImplementation((p: fs.PathLike) => {
      if (String(p) === "/media/movies/Ready or Not (2019)") return true
      if (String(p) === "/media/movies/Ready or Not") return true
      return false
    })

    mockReaddir((p, opts) => {
      if (opts?.withFileTypes) {
        // _partitionDirFiles calls: stale dir has poster.jpg, canonical dir has none
        if (String(p) === "/media/movies/Ready or Not (2019)") return [makeDirent("poster.jpg")]
        if (String(p) === "/media/movies/Ready or Not") return []
      }
      // post-move empty check (no withFileTypes)
      return []
    })

    mockDelete()

    const result = await normalizeFolders()
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      "/media/movies/Ready or Not (2019)/poster.jpg",
      "/media/movies/Ready or Not/poster.jpg"
    )
    expect(fs.unlinkSync).toHaveBeenCalledWith("/media/movies/Ready or Not (2019)/poster.jpg")
    expect(fs.rmSync).toHaveBeenCalledWith("/media/movies/Ready or Not (2019)", { recursive: true })
    expect(refreshFolderStats).toHaveBeenCalledWith("f1")
    expect(result.merged).toBe(1)
    expect(result.conflicts).toBe(0)
  })

  it("does NOT conflict when stale has meta.json and canonical has meta.yml (different filenames)", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Dir A", tmdbId: 5, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
      { folderId: "f1", title: "Dir B", tmdbId: 5, mediaType: "movie", matchSource: "plex", matchedAt: 2000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Dir A": 5 })
    vi.mocked(fs.existsSync).mockReturnValue(true)

    mockReaddir((p, opts) => {
      if (!opts?.withFileTypes) return []
      if (String(p).endsWith("Dir A")) return [makeDirent("meta.yml")]
      return [makeDirent("meta.json")]
    })

    mockDelete()

    const result = await normalizeFolders()
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      expect.stringContaining("Dir B/meta.json"),
      expect.stringContaining("Dir A/meta.json")
    )
    expect(fs.mkdirSync).not.toHaveBeenCalledWith(
      expect.stringContaining("trash"),
      expect.anything()
    )
    expect(result.merged).toBe(1)
    expect(result.conflicts).toBe(0)
  })

  it("moves all files (poster + season) when no conflict, deletes stale dir", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Show A",        tmdbId: 10, mediaType: "tv", matchSource: "plex",   matchedAt: 1000 },
      { folderId: "f1", title: "Show A (2021)", tmdbId: 10, mediaType: "tv", matchSource: "search", matchedAt: 2000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Show A": 10 })

    // Both dirs exist on disk
    vi.mocked(fs.existsSync).mockImplementation((p: fs.PathLike) => {
      if (String(p) === "/media/movies/Show A") return true
      if (String(p) === "/media/movies/Show A (2021)") return true
      return false
    })

    mockReaddir((p, opts) => {
      if (!opts?.withFileTypes) return []  // post-move empty check
      if (String(p).endsWith("Show A (2021)")) return [makeDirent("poster.jpg"), makeDirent("Season01.webp")]
      return []  // canonical has no files
    })

    mockDelete()

    const result = await normalizeFolders()
    expect(fs.copyFileSync).toHaveBeenCalledTimes(2)
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      "/media/movies/Show A (2021)/poster.jpg",
      "/media/movies/Show A/poster.jpg"
    )
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      "/media/movies/Show A (2021)/Season01.webp",
      "/media/movies/Show A/Season01.webp"
    )
    expect(fs.rmSync).toHaveBeenCalledWith("/media/movies/Show A (2021)", { recursive: true })
    expect(result.merged).toBe(1)
  })

  it("merges stale dir with no files (empty dir)", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Dir A", tmdbId: 20, mediaType: "movie", matchSource: "plex",   matchedAt: 1000 },
      { folderId: "f1", title: "Dir B", tmdbId: 20, mediaType: "movie", matchSource: "search", matchedAt: 2000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Dir A": 20 })
    vi.mocked(fs.existsSync).mockReturnValue(true)

    // Both dirs return no files — stale is empty
    vi.mocked(fs.readdirSync).mockReturnValue([] as unknown as DirEntries)

    mockDelete()

    const result = await normalizeFolders()
    expect(fs.copyFileSync).not.toHaveBeenCalled()
    expect(fs.rmSync).toHaveBeenCalledWith(expect.stringContaining("Dir B"), { recursive: true })
    expect(result.merged).toBe(1)
    expect(result.conflicts).toBe(0)
  })

  it("logs normalize_stale_not_empty when stale dir has a subdirectory after moving all files", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Dir A", tmdbId: 30, mediaType: "tv", matchSource: "plex",   matchedAt: 1000 },
      { folderId: "f1", title: "Dir B", tmdbId: 30, mediaType: "tv", matchSource: "search", matchedAt: 2000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Dir A": 30 })
    vi.mocked(fs.existsSync).mockReturnValue(true)

    mockReaddir((p, opts) => {
      if (opts?.withFileTypes) return []  // no files to move
      // post-move check: subdir remains
      return [{ name: "Extras" }]
    })

    const result = await normalizeFolders()
    expect(fs.rmSync).not.toHaveBeenCalled()
    expect(result.merged).toBe(0)
    expect(result.skipped).toBe(0)
    expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "normalize_stale_not_empty" })
    )
  })

  it("trashes conflicting poster, moves non-conflicting Season01, merges stale dir", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Show A",        tmdbId: 10, mediaType: "tv", matchSource: "plex",   matchedAt: 1000 },
      { folderId: "f1", title: "Show A (2021)", tmdbId: 10, mediaType: "tv", matchSource: "search", matchedAt: 2000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Show A": 10 })

    vi.mocked(fs.existsSync).mockImplementation((p: fs.PathLike) => {
      if (String(p) === "/media/movies/Show A") return true
      if (String(p) === "/media/movies/Show A (2021)") return true
      return false
    })

    mockReaddir((p, opts) => {
      if (!opts?.withFileTypes) return []
      // canonical has poster.jpg; stale has poster.jpg (conflict) + Season01.webp (no conflict)
      if (String(p).endsWith("Show A (2021)")) return [makeDirent("poster.jpg"), makeDirent("Season01.webp")]
      return [makeDirent("poster.jpg")]  // canonical
    })

    mockDelete()

    const result = await normalizeFolders()
    // poster.jpg → trash
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      "/media/movies/Show A (2021)/poster.jpg",
      expect.stringContaining("trash/f1/Show A (2021)-testrunid/poster.jpg")
    )
    // Season01.webp → canonical
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      "/media/movies/Show A (2021)/Season01.webp",
      "/media/movies/Show A/Season01.webp"
    )
    expect(fs.rmSync).toHaveBeenCalledWith("/media/movies/Show A (2021)", { recursive: true })
    expect(result.conflicts).toBe(1)
    expect(result.merged).toBe(1)
  })

  it("trashes all files when all conflict, still merges stale dir", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Dir A", tmdbId: 1, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
      { folderId: "f1", title: "Dir B", tmdbId: 1, mediaType: "movie", matchSource: "plex", matchedAt: 2000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Dir A": 1 })
    vi.mocked(fs.existsSync).mockReturnValue(true)

    mockReaddir((p, opts) => {
      if (!opts?.withFileTypes) return []
      return [makeDirent("poster.jpg")]  // both dirs have poster.jpg
    })

    mockDelete()

    const result = await normalizeFolders()
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      expect.stringContaining("Dir B/poster.jpg"),
      expect.stringContaining("trash/f1/Dir B-testrunid/poster.jpg")
    )
    expect(fs.rmSync).toHaveBeenCalledWith(expect.stringContaining("Dir B"), { recursive: true })
    expect(result.conflicts).toBe(1)
    expect(result.merged).toBe(1)
  })

  it("merges stale dir without conflict — no trash dir created", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Dir A", tmdbId: 20, mediaType: "movie", matchSource: "plex",   matchedAt: 1000 },
      { folderId: "f1", title: "Dir B", tmdbId: 20, mediaType: "movie", matchSource: "search", matchedAt: 2000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Dir A": 20 })
    vi.mocked(fs.existsSync).mockReturnValue(true)

    mockReaddir((p, opts) => {
      if (!opts?.withFileTypes) return []
      if (String(p).endsWith("Dir B")) return [makeDirent("poster.jpg")]
      return []  // canonical has no files
    })

    mockDelete()

    const result = await normalizeFolders()
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      expect.stringContaining("Dir B/poster.jpg"),
      expect.stringContaining("Dir A/poster.jpg")
    )
    expect(fs.mkdirSync).not.toHaveBeenCalledWith(
      expect.stringContaining("trash"),
      expect.anything()
    )
    expect(fs.rmSync).toHaveBeenCalledWith(expect.stringContaining("Dir B"), { recursive: true })
    expect(result.conflicts).toBe(0)
    expect(result.merged).toBe(1)
  })

  it("normalize_conflict log is WARN with trash field", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Dir A", tmdbId: 2, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
      { folderId: "f1", title: "Dir B", tmdbId: 2, mediaType: "movie", matchSource: "plex", matchedAt: 2000 },
    ]
    mockSelect(rows)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Dir A": 2 })
    vi.mocked(fs.existsSync).mockReturnValue(true)

    mockReaddir((p, opts) => {
      if (!opts?.withFileTypes) return []
      return [makeDirent("poster.jpg")]  // both dirs have poster.jpg
    })

    mockDelete()

    await normalizeFolders()
    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: "normalize_conflict",
        trash: expect.stringContaining("trash/"),
      })
    )
  })
})

describe("normalizeFolders — rename pass", () => {
  it("renames dir on disk and updates DB row", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Interstellar (2014)", tmdbId: 157336, mediaType: "movie", matchSource: "search", matchedAt: 1000 },
    ]
    mockSelect(rows)

    // Plex has the file under "Interstellar" (no year) — canonical name
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ Interstellar: 157336 })
    // current dir exists on disk; canonical does not yet
    vi.mocked(fs.existsSync).mockImplementation((p: fs.PathLike) => {
      if (String(p) === "/media/movies/Interstellar (2014)") return true
      return false
    })
    mockDelete()
    mockInsert()

    const result = await normalizeFolders()
    expect(fs.renameSync).toHaveBeenCalledWith(
      "/media/movies/Interstellar (2014)",
      "/media/movies/Interstellar"
    )
    expect(refreshFolderStats).toHaveBeenCalledWith("f1")
    expect(result.renamed).toBe(1)
  })

  it("does not rename when canonical dir already exists on disk", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Old Name", tmdbId: 7, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
    ]
    mockSelect(rows)

    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "New Name": 7 })
    vi.mocked(fs.existsSync).mockReturnValue(true) // canonical dir exists — blocked

    const result = await normalizeFolders()
    expect(fs.renameSync).not.toHaveBeenCalled()
    expect(result.renamed).toBe(0)
  })

  it("skips dir not found in Plex", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "Some Movie", tmdbId: 5, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
    ]
    mockSelect(rows)

    // Plex doesn't know about this tmdbId
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Other Movie": 999 })
    vi.mocked(fs.existsSync).mockReturnValue(false)

    const result = await normalizeFolders()
    expect(fs.renameSync).not.toHaveBeenCalled()
    expect(result.renamed).toBe(0)
  })
})

describe("normalizeFolders — manual match guard bypass", () => {
  beforeEach(() => {
    vi.mocked(fetchPlexCollections).mockResolvedValue([])
  })

  it("RENAME pass: manual match renames unconditionally even when guard would block (year mismatch)", async () => {
    mockSelect([FOLDER])
    const rows = [
      // "Speed (1994)" on disk — Plex canonical is "Speed (2094)"; year mismatch means
      // _isSafeToNormalize returns false for non-manual rows, but manual bypasses the guard
      { folderId: "f1", title: "Speed (1994)", tmdbId: 9432, mediaType: "movie", matchSource: "manual", matchedAt: 1000 },
    ]
    mockSelect(rows)
    mockSelect([])   // plexCollections
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Speed (2094)": 9432 })
    // currentPath exists; canonicalPath does NOT
    vi.mocked(fs.existsSync).mockImplementation((p: fs.PathLike) => {
      if (String(p) === "/media/movies/Speed (1994)") return true
      return false
    })
    mockDelete()
    mockInsert()

    const result = await normalizeFolders()
    expect(fs.renameSync).toHaveBeenCalledWith(
      "/media/movies/Speed (1994)",
      "/media/movies/Speed (2094)"
    )
    expect(result.renamed).toBe(1)
  })

  it("MERGE pass: all-manual group merges unconditionally without calling _isSafeToNormalize", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "It (2017)",  tmdbId: 335797, mediaType: "movie", matchSource: "manual", matchedAt: 1000 },
      { folderId: "f1", title: "It Chapter", tmdbId: 335797, mediaType: "movie", matchSource: "manual", matchedAt: 2000 },
    ]
    mockSelect(rows)
    mockSelect([])   // plexCollections
    // Canonical is "It Chapter" — "It (2017)" is the stale dir
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "It Chapter": 335797 })
    vi.mocked(fs.existsSync).mockReturnValue(true)
    mockReaddir((p, opts) => {
      if (!opts?.withFileTypes) return []
      if (String(p).includes("It (2017)")) return [makeDirent("poster.jpg")]
      return []
    })
    mockDelete()

    const result = await normalizeFolders()
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      "/media/movies/It (2017)/poster.jpg",
      "/media/movies/It Chapter/poster.jpg"
    )
    expect(fs.rmSync).toHaveBeenCalledWith("/media/movies/It (2017)", { recursive: true })
    expect(result.merged).toBe(1)
  })

  it("MERGE pass: mixed group (one manual, one plex) still runs safety guard — blocks dissimilar title", async () => {
    mockSelect([FOLDER])
    const rows = [
      { folderId: "f1", title: "It (2017)",  tmdbId: 335797, mediaType: "movie", matchSource: "manual", matchedAt: 1000 },
      { folderId: "f1", title: "Us (2019)",  tmdbId: 335797, mediaType: "movie", matchSource: "plex",   matchedAt: 2000 },
    ]
    mockSelect(rows)
    mockSelect([])   // plexCollections
    // Plex canonical is "Us (2019)" — stale is "It (2017)" (manual, but mixed group)
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Us (2019)": 335797 })
    vi.mocked(fs.existsSync).mockReturnValue(true)
    mockReaddir((p, opts) => {
      if (opts?.withFileTypes) return [makeDirent("poster.jpg")]
      return []
    })
    mockDelete()

    const result = await normalizeFolders()
    // _isSafeToNormalize should block: "It (2017)" vs "Us (2019)" — year mismatch + title mismatch
    expect(fs.copyFileSync).not.toHaveBeenCalled()
    expect(fs.rmSync).not.toHaveBeenCalled()
    expect(result.merged).toBe(0)
    expect(result.skipped).toBe(1)
  })
})

describe("normalizeFolders — collection pass", () => {
  beforeEach(() => {
    vi.mocked(fetchPlexCollections).mockResolvedValue([])
  })

  it("skips collection pass when fetchPlexCollections throws", async () => {
    mockSelect([FOLDER])
    mockSelect([])   // posterMatches
    // plexCollections select never reached when Plex fetch throws — no third mockSelect
    vi.mocked(fetchPlexCollections).mockRejectedValue(new Error("network error"))

    const result = await normalizeFolders()
    expect(result.collectionRenamed).toBe(0)
    expect(result.collectionMerged).toBe(0)
    expect(vi.mocked(logger.error)).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "normalize_collection_plex_map_failed" })
    )
  })

  it("skips rows with null plexRatingKey", async () => {
    mockSelect([FOLDER])
    mockSelect([])   // posterMatches
    mockSelect([{ id: "c1", folderId: "f1", title: "MCU", plexRatingKey: null }])  // plexCollections
    vi.mocked(fetchPlexCollections).mockResolvedValue([{ title: "MCU", ratingKey: "rk1", summary: null, thumbUrl: "" }])

    const result = await normalizeFolders()
    expect(result.collectionRenamed).toBe(0)
    expect(fs.renameSync).not.toHaveBeenCalled()
  })

  it("skips group when plexRatingKey not found in Plex map", async () => {
    mockSelect([FOLDER])
    mockSelect([])   // posterMatches
    mockSelect([{ id: "c1", folderId: "f1", title: "MCU", plexRatingKey: "deleted-rk" }])  // plexCollections
    // Plex map has no entry for "deleted-rk"
    vi.mocked(fetchPlexCollections).mockResolvedValue([{ title: "Other", ratingKey: "other-rk", summary: null, thumbUrl: "" }])

    await normalizeFolders()
    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "normalize_collection_skipped_not_in_plex" })
    )
  })

  it("renames single collection dir to Plex canonical (clean rename — canonical dir absent)", async () => {
    mockSelect([FOLDER])
    mockSelect([])   // posterMatches
    mockSelect([{ id: "c1", folderId: "f1", title: "MCU Films", plexRatingKey: "rk1" }])  // plexCollections
    vi.mocked(fetchPlexCollections).mockResolvedValue([{ title: "Marvel Cinematic Universe", ratingKey: "rk1", summary: null, thumbUrl: "" }])

    // current dir exists; canonical does NOT
    vi.mocked(fs.existsSync).mockImplementation((p: fs.PathLike) => {
      if (String(p) === "/media/movies/MCU Films") return true
      return false
    })
    mockUpdate()

    const result = await normalizeFolders()
    expect(fs.renameSync).toHaveBeenCalledWith(
      "/media/movies/MCU Films",
      "/media/movies/Marvel Cinematic Universe"
    )
    expect(result.collectionRenamed).toBe(1)
    expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "normalize_collection_renamed", from: "MCU Films", to: "Marvel Cinematic Universe" })
    )
  })

  it("merges single collection dir into existing canonical dir (rename-into-existing)", async () => {
    mockSelect([FOLDER])
    mockSelect([])   // posterMatches
    mockSelect([{ id: "c1", folderId: "f1", title: "MCU Films", plexRatingKey: "rk1" }])  // plexCollections
    vi.mocked(fetchPlexCollections).mockResolvedValue([{ title: "Marvel Cinematic Universe", ratingKey: "rk1", summary: null, thumbUrl: "" }])

    // BOTH current dir and canonical dir already exist on disk
    vi.mocked(fs.existsSync).mockReturnValue(true)
    mockReaddir((p, opts) => {
      if (!opts?.withFileTypes) return []  // post-move empty check → dir is empty
      if (String(p).includes("MCU Films")) return [makeDirent("poster.jpg")]
      return []  // canonical has no files
    })
    mockUpdate()

    const result = await normalizeFolders()
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      "/media/movies/MCU Films/poster.jpg",
      "/media/movies/Marvel Cinematic Universe/poster.jpg"
    )
    expect(fs.rmSync).toHaveBeenCalledWith("/media/movies/MCU Films", { recursive: true })
    expect(result.collectionMerged).toBe(1)
    expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "normalize_collection_merged", stale: "MCU Films", canonical: "Marvel Cinematic Universe" })
    )
  })

  it("prunes orphaned collection row (dir missing, title already canonical)", async () => {
    mockSelect([FOLDER])
    mockSelect([])   // posterMatches
    mockSelect([{ id: "c1", folderId: "f1", title: "Ghost Collection", plexRatingKey: "rk1" }])  // plexCollections
    vi.mocked(fetchPlexCollections).mockResolvedValue([{ title: "Ghost Collection", ratingKey: "rk1", summary: null, thumbUrl: "" }])

    // dir does NOT exist on disk
    vi.mocked(fs.existsSync).mockReturnValue(false)
    mockDelete()

    await normalizeFolders()
    expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "normalize_collection_orphan_pruned", dir: "Ghost Collection" })
    )
  })

  it("skips collection row when title already matches canonical and dir exists", async () => {
    mockSelect([FOLDER])
    mockSelect([])   // posterMatches
    mockSelect([{ id: "c1", folderId: "f1", title: "MCU", plexRatingKey: "rk1" }])  // plexCollections
    vi.mocked(fetchPlexCollections).mockResolvedValue([{ title: "MCU", ratingKey: "rk1", summary: null, thumbUrl: "" }])

    vi.mocked(fs.existsSync).mockReturnValue(true)

    const result = await normalizeFolders()
    expect(result.collectionRenamed).toBe(0)
    expect(result.collectionMerged).toBe(0)
    expect(fs.renameSync).not.toHaveBeenCalled()
  })

  it("merges two collection rows with same plexRatingKey, moves files, deletes stale row", async () => {
    mockSelect([FOLDER])
    mockSelect([])   // posterMatches
    mockSelect([
      { id: "c1", folderId: "f1", title: "Mission Impossible",  plexRatingKey: "rk1" },
      { id: "c2", folderId: "f1", title: "Mission: Impossible", plexRatingKey: "rk1" },
    ])  // plexCollections
    vi.mocked(fetchPlexCollections).mockResolvedValue([{ title: "Mission: Impossible", ratingKey: "rk1", summary: null, thumbUrl: "" }])

    // both dirs exist; stale has poster.jpg, canonical has none
    vi.mocked(fs.existsSync).mockReturnValue(true)
    mockReaddir((p, opts) => {
      if (!opts?.withFileTypes) return []  // post-move empty check
      if (String(p).includes("Mission Impossible") && !String(p).includes(":")) return [makeDirent("poster.jpg")]
      return []  // canonical has no files
    })
    mockDelete()

    const result = await normalizeFolders()
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      "/media/movies/Mission Impossible/poster.jpg",
      "/media/movies/Mission: Impossible/poster.jpg"
    )
    expect(fs.rmSync).toHaveBeenCalledWith("/media/movies/Mission Impossible", { recursive: true })
    expect(result.collectionMerged).toBe(1)
    expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "normalize_collection_merged", stale: "Mission Impossible", canonical: "Mission: Impossible" })
    )
  })

  it("trashes conflicting file during collection merge", async () => {
    mockSelect([FOLDER])
    mockSelect([])   // posterMatches
    mockSelect([
      { id: "c1", folderId: "f1", title: "Coll A", plexRatingKey: "rk1" },
      { id: "c2", folderId: "f1", title: "Coll B", plexRatingKey: "rk1" },
    ])  // plexCollections
    vi.mocked(fetchPlexCollections).mockResolvedValue([{ title: "Coll B", ratingKey: "rk1", summary: null, thumbUrl: "" }])

    vi.mocked(fs.existsSync).mockReturnValue(true)
    mockReaddir((p, opts) => {
      if (!opts?.withFileTypes) return []
      return [makeDirent("poster.jpg")]  // both dirs have poster.jpg → conflict
    })
    mockDelete()

    const result = await normalizeFolders()
    expect(fs.copyFileSync).toHaveBeenCalledWith(
      expect.stringContaining("Coll A/poster.jpg"),
      expect.stringContaining("trash/f1/Coll A-testrunid/poster.jpg")
    )
    expect(result.conflicts).toBe(1)
    expect(result.collectionMerged).toBe(1)
    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith(
      expect.objectContaining({ msg: "normalize_collection_conflict" })
    )
  })
})

describe("normalizeFolders — post-normalize refresh", () => {
  beforeEach(() => {
    vi.mocked(fetchPlexCollections).mockResolvedValue([])
  })

  it("calls refreshCardData for each merged canonical title", async () => {
    const rows = [
      { folderId: "f1", title: "Ready or Not (2018)", tmdbId: 1, mediaType: "movie", matchSource: "plex", matchedAt: 0 },
      { folderId: "f1", title: "Ready or Not (2019)", tmdbId: 1, mediaType: "movie", matchSource: "plex", matchedAt: 0 },
    ]
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Ready or Not (2018)": 1, "Ready or Not (2019)": 1 })
    mockSelect([FOLDER])     // assetFolders
    mockSelect(rows)          // posterMatches
    mockSelect([])            // plexCollections
    mockDelete()

    vi.mocked(fs.existsSync).mockImplementation((p) =>
      p === "/media/movies/Ready or Not (2018)" || p === "/media/movies/Ready or Not (2019)"
    )
    vi.mocked(fs.readdirSync).mockReturnValue([])

    await normalizeFolders()

    expect(refreshCardData).toHaveBeenCalledWith("f1", "Ready or Not (2019)")
    expect(refreshCardData).toHaveBeenCalledTimes(1)
  })

  it("calls refreshCardData for each renamed canonical title", async () => {
    const rows = [
      { folderId: "f1", title: "It (2017)", tmdbId: 5, mediaType: "movie", matchSource: "manual", matchedAt: 0 },
    ]
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "It (2017) (Remake)": 5 })
    mockSelect([FOLDER])
    mockSelect(rows)
    mockSelect([])
    mockDelete()
    mockInsert()

    vi.mocked(fs.existsSync).mockImplementation((p) => p === "/media/movies/It (2017)")

    await normalizeFolders()

    expect(refreshCardData).toHaveBeenCalledWith("f1", "It (2017) (Remake)")
    expect(refreshCardData).toHaveBeenCalledTimes(1)
  })

  it("does not call refreshCardData when nothing was normalized", async () => {
    const rows = [
      { folderId: "f1", title: "Inception (2010)", tmdbId: 9, mediaType: "movie", matchSource: "plex", matchedAt: 0 },
    ]
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Inception (2010)": 9 })
    mockSelect([FOLDER])
    mockSelect(rows)
    mockSelect([])

    await normalizeFolders()

    expect(refreshCardData).not.toHaveBeenCalled()
  })

  it("does not propagate errors from refreshCardData", async () => {
    const rows = [
      { folderId: "f1", title: "Ready or Not (2018)", tmdbId: 1, mediaType: "movie", matchSource: "plex", matchedAt: 0 },
      { folderId: "f1", title: "Ready or Not (2019)", tmdbId: 1, mediaType: "movie", matchSource: "plex", matchedAt: 0 },
    ]
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Ready or Not (2018)": 1, "Ready or Not (2019)": 1 })
    mockSelect([FOLDER])
    mockSelect(rows)
    mockSelect([])
    mockDelete()

    vi.mocked(fs.existsSync).mockImplementation((p) =>
      p === "/media/movies/Ready or Not (2018)" || p === "/media/movies/Ready or Not (2019)"
    )
    vi.mocked(fs.readdirSync).mockReturnValue([])
    vi.mocked(refreshCardData).mockRejectedValue(new Error("TMDB timeout"))

    await expect(normalizeFolders()).resolves.toMatchObject({ merged: 1 })
  })
})

describe("normalizeFolders — collection-type folder", () => {
  const COLLECTION_FOLDER = { id: "cf1", path: "/media/collections", type: "collection", plexLibraryKeys: '["1"]' }

  it("skips fetchPlexTmdbMap and runs only the collection pass", async () => {
    mockSelect([COLLECTION_FOLDER])           // db.select call #1: assetFolders
    // No posterMatches mockSelect — query is inside if (folder.type !== "collection") and never runs
    mockSelect([{ id: "c1", folderId: "cf1", title: "MCU Films", plexRatingKey: "rk1" }])  // db.select call #2: plexCollections

    vi.mocked(fetchPlexCollections).mockResolvedValue([
      { title: "Marvel Cinematic Universe", ratingKey: "rk1", summary: null, thumbUrl: "" },
    ])

    vi.mocked(fs.existsSync).mockImplementation((p: fs.PathLike) => {
      if (String(p) === "/media/collections/MCU Films") return true
      return false
    })
    mockUpdate()

    const result = await normalizeFolders()

    expect(fetchPlexTmdbMap).not.toHaveBeenCalled()
    expect(fs.renameSync).toHaveBeenCalledWith(
      "/media/collections/MCU Films",
      "/media/collections/Marvel Cinematic Universe"
    )
    expect(result.collectionRenamed).toBe(1)
    expect(refreshFolderStats).toHaveBeenCalledWith("cf1")
    expect(refreshCardData).toHaveBeenCalledWith("cf1", "Marvel Cinematic Universe")
  })

  it("single-entry merge: calls refreshCardData with canonical title", async () => {
    mockSelect([COLLECTION_FOLDER])           // db.select call #1: assetFolders
    mockSelect([{ id: "c1", folderId: "cf1", title: "Old MCU", plexRatingKey: "rk1" }])  // db.select call #2: plexCollections

    vi.mocked(fetchPlexCollections).mockResolvedValue([
      { title: "Marvel Cinematic Universe", ratingKey: "rk1", summary: null, thumbUrl: "" },
    ])

    // Both currentPath and canonicalPath exist → merge branch
    vi.mocked(fs.existsSync).mockImplementation((p: fs.PathLike) => {
      const s = String(p)
      return s === "/media/collections/Old MCU" || s === "/media/collections/Marvel Cinematic Universe"
    })
    vi.mocked(fs.readdirSync).mockReturnValue([] as unknown as DirEntries)  // empty after move → rmSync branch
    mockUpdate()

    const result = await normalizeFolders()

    expect(result.collectionMerged).toBe(1)
    expect(refreshCardData).toHaveBeenCalledWith("cf1", "Marvel Cinematic Universe")
  })

  it("multi-entry merge: calls refreshCardData once with canonical title", async () => {
    mockSelect([COLLECTION_FOLDER])           // db.select call #1: assetFolders
    mockSelect([                              // db.select call #2: plexCollections — two rows, same ratingKey
      { id: "c1", folderId: "cf1", title: "MCU",       plexRatingKey: "rk1" },
      { id: "c2", folderId: "cf1", title: "MCU Films",  plexRatingKey: "rk1" },
    ])

    vi.mocked(fetchPlexCollections).mockResolvedValue([
      { title: "Marvel Cinematic Universe", ratingKey: "rk1", summary: null, thumbUrl: "" },
    ])

    // canonical does NOT exist (triggers mkdirSync); stale paths exist
    vi.mocked(fs.existsSync).mockImplementation((p: fs.PathLike) => {
      const s = String(p)
      return s === "/media/collections/MCU" || s === "/media/collections/MCU Films"
    })
    vi.mocked(fs.readdirSync).mockReturnValue([] as unknown as DirEntries)  // empty after move → rmSync branch
    mockInsert()    // insert canonical row (db.insert call inside multi-entry group)
    mockDelete()    // delete stale rows (two iterations, mockReturnValue covers both)

    const result = await normalizeFolders()

    expect(result.collectionMerged).toBe(2)
    expect(refreshCardData).toHaveBeenCalledTimes(1)
    expect(refreshCardData).toHaveBeenCalledWith("cf1", "Marvel Cinematic Universe")
  })
})
