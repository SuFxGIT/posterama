// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

let root: string

async function load() {
  vi.resetModules()
  vi.stubEnv("DB_PATH", ":memory:")
  vi.stubEnv("ORIGINALS_PATH", join(root, "originals"))
  const [{ db }, schema, stats, activity] = await Promise.all([
    import("@/lib/db"),
    import("@/lib/schema"),
    import("@/lib/dashboard-stats"),
    import("@/lib/activity"),
  ])
  return { db, schema, stats, activity }
}

function dir(path: string, files: string[] = []) {
  mkdirSync(path, { recursive: true })
  for (const f of files) writeFileSync(join(path, f), "x")
}

describe("appliedCount", () => {
  it("reads the true figure from the summary, falling back to stored items", async () => {
    root = mkdtempSync(join(tmpdir(), "dash-"))
    const { stats } = await load()
    expect(stats.appliedCount("Applied Bottom-logo to 1234 of 1500 posters in Movies, 3 skipped", "[]")).toBe(1234)
    expect(stats.appliedCount("Applied A to B to 1 of 1 poster in TV", "[]")).toBe(1)
    expect(stats.appliedCount("something else", JSON.stringify([{ title: "a", result: "applied" }, { title: "b", result: "failed" }]))).toBe(1)
    expect(stats.appliedCount("something else", "not json")).toBe(0)
  })
})

describe("getDashboardStats", () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "dash-"))
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })

  it("counts titles and collections from disk, matches, edits, seasons and the week", async () => {
    const movies = join(root, "Movies")
    dir(join(movies, "Alien (1979)"), ["poster.jpg"])
    dir(join(movies, "Heat (1995)"))
    dir(join(movies, "Alien Collection"), ["poster.png"])
    dir(join(movies, "Empty Collection"))
    dir(join(root, "originals", "m1", "Alien (1979)"), ["poster.jpg"])
    const tv = join(root, "TV")
    dir(join(tv, "Dark (2017)"), ["poster.jpg"])

    const { db, schema, stats, activity } = await load()
    db.insert(schema.assetFolders).values([
      { id: "m1", label: "Movies", type: "movie", path: movies },
      { id: "t1", label: "TV", type: "tv", path: tv },
    ]).run()
    db.insert(schema.plexCollections).values([
      { id: "c1", folderId: "m1", title: "Alien Collection" },
      { id: "c2", folderId: "m1", title: "Empty Collection" },
    ]).run()
    db.insert(schema.posterMatches).values({ folderId: "m1", title: "Alien (1979)", tmdbId: 348, mediaType: "movie" }).run()
    db.insert(schema.seasonPosterStates).values([
      { folderId: "t1", dirTitle: "Dark (2017)", seasonNumber: 1, hasPoster: true },
      { folderId: "t1", dirTitle: "Dark (2017)", seasonNumber: 2, hasPoster: false },
      { folderId: "t1", dirTitle: "Gone Show", seasonNumber: 1, hasPoster: true },
    ]).run()
    activity.recordActivity({ kind: "templates", summary: "Applied X to 2 of 3 posters in Movies, 1 skipped" })
    activity.recordActivity({ kind: "posters", summary: "Saved Alien", trigger: "editor" })
    activity.recordActivity({ kind: "posters", summary: "Restored the original poster of Alien" })
    activity.recordActivity({ kind: "tasks", summary: "Quick Sync failed", level: "error" })

    const s = stats.getDashboardStats()
    const m = s.folders.find((f) => f.id === "m1")!
    expect(m).toMatchObject({
      titles: 2, titlesWithPoster: 1, matched: 1, collections: 2, collectionsWithPoster: 1,
      edited: 1, missing: 1, missingSample: ["Heat (1995)"], seasons: null,
    })
    const t = s.folders.find((f) => f.id === "t1")!
    expect(t).toMatchObject({ titles: 1, titlesWithPoster: 1, missing: 0, seasons: { total: 2, withPoster: 1 } })
    expect(s.week).toEqual({ templateRuns: 1, postersApplied: 2, editorSaves: 1, restores: 1, errors: 1 })
  })

  it("survives a folder path that no longer exists", async () => {
    const { db, schema, stats } = await load()
    db.insert(schema.assetFolders).values({ id: "x", label: "Gone", type: "movie", path: join(root, "nope") }).run()
    expect(stats.getDashboardStats().folders[0]).toMatchObject({ titles: 0, missing: 0 })
  })
})
