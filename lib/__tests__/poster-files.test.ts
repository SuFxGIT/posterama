// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"

let root: string

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

async function load() {
  vi.resetModules()
  vi.stubEnv("ORIGINALS_PATH", join(root, "originals"))
  vi.stubEnv("THUMBS_PATH", join(root, "thumbs"))
  return import("@/lib/poster-files")
}

describe("poster-files", () => {
  let titleDir: string
  let src: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "posterama-"))
    titleDir = join(root, "assets", "Movie (2020)")
    mkdirSync(titleDir, { recursive: true })
    src = join(root, "render.png")
    writeFileSync(src, "rendered")
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })

  it("keeps the first original and overwrites the file Kometa reads", async () => {
    const { savePoster, findOriginalPoster, titlesWithOriginal } = await load()
    writeFileSync(join(titleDir, "poster.jpg"), "original")

    savePoster({ folderId: "f", dirTitle: "Movie (2020)", titleDir, srcPath: src })
    writeFileSync(src, "rendered again")
    savePoster({ folderId: "f", dirTitle: "Movie (2020)", titleDir, srcPath: src })

    expect(readdirSync(titleDir)).toEqual(["poster.jpg"])
    expect(readFileSync(join(titleDir, "poster.jpg"), "utf8")).toBe("rendered again")
    expect(readFileSync(findOriginalPoster("f", "Movie (2020)")!, "utf8")).toBe("original")
    expect(titlesWithOriginal("f")).toEqual(new Set(["Movie (2020)"]))
  })

  it("writes poster.png with no original when the folder had no poster", async () => {
    const { savePoster, findOriginalPoster } = await load()
    savePoster({ folderId: "f", dirTitle: "Movie (2020)", titleDir, srcPath: src })
    expect(existsSync(join(titleDir, "poster.png"))).toBe(true)
    expect(findOriginalPoster("f", "Movie (2020)")).toBeNull()
  })

  it("replaces an existing zero-padded season file instead of adding a second one", async () => {
    const { savePoster } = await load()
    writeFileSync(join(titleDir, "Season01.jpg"), "season original")
    savePoster({ folderId: "f", dirTitle: "Movie (2020)", titleDir, srcPath: src, seasonNumber: 1 })
    expect(readdirSync(titleDir)).toEqual(["Season01.jpg"])
  })

  it("restores every kept original and forgets them", async () => {
    const { savePoster, restoreOriginals, findOriginalPoster } = await load()
    writeFileSync(join(titleDir, "poster.jpg"), "original")
    writeFileSync(join(titleDir, "Season01.jpg"), "season original")
    savePoster({ folderId: "f", dirTitle: "Movie (2020)", titleDir, srcPath: src })
    savePoster({ folderId: "f", dirTitle: "Movie (2020)", titleDir, srcPath: src, seasonNumber: 1 })

    expect(restoreOriginals({ folderId: "f", dirTitle: "Movie (2020)", titleDir })).toBe(2)
    expect(readFileSync(join(titleDir, "poster.jpg"), "utf8")).toBe("original")
    expect(readFileSync(join(titleDir, "Season01.jpg"), "utf8")).toBe("season original")
    expect(findOriginalPoster("f", "Movie (2020)")).toBeNull()
  })
})
