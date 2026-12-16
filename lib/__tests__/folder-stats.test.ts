// @vitest-environment node
import { describe, it, expect, afterEach, vi } from "vitest"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

let root: string

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

describe("refreshFolderStats", () => {
  it("counts matched the way the grid filter does: a TMDB match or a Plex collection", async () => {
    root = mkdtempSync(join(tmpdir(), "stats-"))
    const movies = join(root, "Movies")
    for (const [name, files] of [
      ["Alien (1979)", ["poster.jpg"]],
      ["Heat (1995)", []],                     // no match: the one unmatched title
      ["Alien Collection", ["poster.png"]],    // Plex collection: counts as matched
      ["Orphan (2009)", []],                   // match row without media details: unmatched, like the grid
    ] as const) {
      mkdirSync(join(movies, name), { recursive: true })
      for (const f of files) writeFileSync(join(movies, name, f), "x")
    }
    vi.resetModules()
    vi.stubEnv("DB_PATH", ":memory:")
    const [{ db, getAssetFolderById }, schema, { refreshFolderStats }] = await Promise.all([
      import("@/lib/db"), import("@/lib/schema"), import("@/lib/folder-stats"),
    ])
    db.insert(schema.assetFolders).values({ id: "m1", label: "Movies", type: "movie", path: movies }).run()
    db.insert(schema.plexCollections).values({ id: "c1", folderId: "m1", title: "Alien Collection" }).run()
    db.insert(schema.mediaItems).values({ tmdbId: 348, mediaType: "movie", title: "Alien", year: 1979 }).run()
    db.insert(schema.posterMatches).values([
      { folderId: "m1", title: "Alien (1979)", tmdbId: 348, mediaType: "movie" },
      { folderId: "m1", title: "Orphan (2009)", tmdbId: 9999, mediaType: "movie" },
      { folderId: "m1", title: "Gone (2001)", tmdbId: 348, mediaType: "movie" },  // folder no longer on disk
    ]).run()

    refreshFolderStats("m1")
    const f = getAssetFolderById("m1")!
    expect(f.totalCount).toBe(4)
    expect(f.matchedCount).toBe(2)
    expect(f.unmatchedCount).toBe(2)
    expect(f.collectionCount).toBe(1)
    expect(f.withPosterCount).toBe(2)
  })
})
