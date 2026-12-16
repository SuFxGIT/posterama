// @vitest-environment node
// Ported from Assetory's tests/test_cleanup.py and test_create_folders.py.
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { findCandidates, type Candidate } from "@/lib/housekeeping/candidates"
import { kometaFolderName, compact, baseTitle, looseName } from "@/lib/housekeeping/names"
import { missingFolders, scanLibrary, usedFolders, plexFolderNames, collectionFolders, type PlexTitle } from "@/lib/housekeeping/match"
import { batchDates, listTrash, merge, moveToTrash, purgeExpired, restore, deleteForever } from "@/lib/housekeeping/trash"

let root: string
let assets: string
let trash: string

function mk(tree: Record<string, string[]>) {
  for (const [path, files] of Object.entries(tree)) {
    mkdirSync(join(assets, path), { recursive: true })
    for (const f of files) writeFileSync(join(assets, path, f), "x")
  }
}
const lib = (name: string) => join(assets, name)
const libs = (...names: string[]) => new Map(names.map((n) => [n, lib(n)] as const))
const pick = (cs: Candidate[]) => cs.map((c) => [c.folder, c.reason, c.mergeFrom ?? null])

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hk-"))
  assets = join(root, "assets")
  trash = join(root, "trash")
  mkdirSync(assets)
  mkdirSync(trash)
  process.env.TRASH_PATH = trash
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  delete process.env.TRASH_PATH
})

describe("names", () => {
  it("makes collection names folder-safe like Kometa", () => {
    expect(kometaFolderName("Mission: Impossible")).toBe("Mission Impossible")
    expect(kometaFolderName("Monsters, Inc.")).toBe("Monsters, Inc")
    expect(kometaFolderName("Before...")).toBe("Before")
    expect(kometaFolderName("Spider-Man: Spider-Verse")).toBe("Spider-Man Spider-Verse")
  })
  it("compares titles loosely", () => {
    expect(looseName("Man vs. Baby (2025)")).toBe(looseName("Man Vs Baby (2025)"))
    expect(baseTitle("Ajin (2016)")).toBe(baseTitle("Ajin"))
    expect(compact("Howl's Moving Castle (2004)")).toBe(compact("Howls Moving Castle (2004)"))
    expect(compact("Love, Death & Robots (2019)")).toBe(compact("Love Death and Robots (2019)"))
    expect(compact("Alice in Borderland 2020 (2020)")).toBe(compact("Alice in Borderland (2020)"))
    expect(looseName("Amélie (2001)")).toBe("amélie 2001")
  })
})

describe("findCandidates", () => {
  beforeEach(() => mk({
    "Anime/Ajin": ["poster.png"],
    "Anime/Ajin (2016)": [],
    "Movies/Dune (2021)": ["poster.jpg"],
    "Movies/Gone Film (2019)": ["poster.jpg", "Season01.jpg"],
    "Movies/Some Collection": ["poster.png"],
    "Movies/Notes Only (2020)": ["readme.txt"],
  }))

  it("gives each unused folder a reason", () => {
    const anime = findCandidates(lib("Anime"), "Anime", new Set(["Ajin"]), new Set())
    expect(anime.map((c) => [c.folder, c.reason, c.detail])).toEqual([["Ajin (2016)", "empty", "duplicate of Ajin"]])
    const movies = findCandidates(lib("Movies"), "Movies", new Set(["Dune (2021)"]), new Set())
    expect(pick(movies)).toEqual([["Gone Film (2019)", "not-in-plex", null], ["Some Collection", "unmatched", null]])
  })

  it("trashes and restores, pruning the empty batch", () => {
    const cands = findCandidates(lib("Movies"), "Movies", new Set(["Dune (2021)"]), new Set())
    const { moved, failed } = moveToTrash(libs("Movies"), [{ lib: "Movies", folder: "Gone Film (2019)" }], cands)
    expect(failed).toEqual([])
    expect(existsSync(lib("Movies/Gone Film (2019)"))).toBe(false)
    expect(listTrash().map((t) => [t.lib, t.folder, t.files])).toEqual([["Movies", "Gone Film (2019)", 2]])
    const r = restore(libs("Movies"), [moved[0]!])
    expect(r.failed).toEqual([])
    expect(existsSync(lib("Movies/Gone Film (2019)/poster.jpg"))).toBe(true)
    expect(readdirSync(trash)).toEqual([])
  })

  it("only trashes current candidates, never other paths", () => {
    const cands = findCandidates(lib("Movies"), "Movies", new Set(["Dune (2021)"]), new Set())
    const { moved, failed } = moveToTrash(libs("Movies"), [
      { lib: "Movies", folder: "Dune (2021)" },
      { lib: "..", folder: "etc" },
      { lib: "Movies", folder: "../../x" },
    ], cands)
    expect(moved).toEqual([])
    expect(failed).toHaveLength(3)
    expect(existsSync(lib("Movies/Dune (2021)/poster.jpg"))).toBe(true)
  })

  it("never overwrites on restore", () => {
    const cands = findCandidates(lib("Anime"), "Anime", new Set(["Ajin"]), new Set())
    const { moved } = moveToTrash(libs("Anime"), [{ lib: "Anime", folder: "Ajin (2016)" }], cands)
    mkdirSync(lib("Anime/Ajin (2016)"))
    const r = restore(libs("Anime"), moved)
    expect(r.restored).toEqual([])
    expect(r.failed[0]!.error).toContain("exists")
  })

  it("restores only into a set-up asset folder", () => {
    const cands = findCandidates(lib("Anime"), "Anime", new Set(["Ajin"]), new Set())
    const { moved } = moveToTrash(libs("Anime"), [{ lib: "Anime", folder: "Ajin (2016)" }], cands)
    const r = restore(libs("Movies"), moved)
    expect(r.restored).toEqual([])
    expect(r.failed[0]!.error).toContain("Anime")
  })
})

describe("trash", () => {
  it("reads calendar dates from the batch name", () => {
    expect(batchDates("2026-12-17_020214")).toEqual(["2026-12-17", "2027-01-16"])
    expect(batchDates("odd")).toBeNull()
  })
  it("purges batches older than 30 days", () => {
    mkdirSync(join(trash, "2020-01-01_000000/Movies/Old"), { recursive: true })
    mkdirSync(join(trash, "2999-01-01_000000/Movies/New"), { recursive: true })
    expect(purgeExpired()).toEqual(["2020-01-01_000000"])
    expect(readdirSync(trash)).toEqual(["2999-01-01_000000"])
  })
  it("deletes for good and prunes the batch", () => {
    mkdirSync(join(trash, "2026-12-17_010000/Movies/Gone"), { recursive: true })
    expect(deleteForever([{ batch: "2026-12-17_010000", lib: "Movies", folder: "Gone" }])).toBe(1)
    expect(readdirSync(trash)).toEqual([])
    expect(deleteForever([{ batch: "..", lib: "x", folder: "y" }])).toBe(0)
  })
})

describe("placeholders and merges", () => {
  it("keeps empty folders named after a Plex title", () => {
    mk({ "Movies/Heat (1995)": [], "Movies/Old Leftover (2001)": [] })
    const cands = findCandidates(lib("Movies"), "Movies", new Set(["Heat (1995)"]), new Set(["Heat (1995)"]))
    expect(cands.map((c) => c.folder)).toEqual(["Old Leftover (2001)"])
  })

  it("merges misplaced posters into the folder Plex uses", () => {
    mk({ "Anime/A Little Princess Sara (1985)": [], "Anime/A Little Princess Sara": ["poster.png"] })
    const cands = findCandidates(lib("Anime"), "Anime", new Set(["A Little Princess Sara (1985)"]),
      new Set(["A Little Princess Sara (1985)"]))
    expect(pick(cands)).toEqual([["A Little Princess Sara (1985)", "misplaced", "A Little Princess Sara"]])
    const r = merge(libs("Anime"), [{ lib: "Anime", folder: "A Little Princess Sara (1985)" }], cands)
    expect(r.failed).toEqual([])
    expect(existsSync(lib("Anime/A Little Princess Sara (1985)/poster.png"))).toBe(true)
    expect(existsSync(lib("Anime/A Little Princess Sara"))).toBe(false)
  })

  it("refuses to merge into a folder that is no longer empty", () => {
    mk({ "Anime/Ajin (2016)": [], "Anime/Ajin": ["poster.png"] })
    const cands = findCandidates(lib("Anime"), "Anime", new Set(["Ajin (2016)"]), new Set(["Ajin (2016)"]))
    writeFileSync(lib("Anime/Ajin (2016)/poster.jpg"), "x")
    const r = merge(libs("Anime"), [{ lib: "Anime", folder: "Ajin (2016)" }], cands)
    expect(r.merged).toEqual([])
    expect(r.failed[0]!.error).toContain("no longer empty")
    expect(existsSync(lib("Anime/Ajin/poster.png"))).toBe(true)
  })

  it("never merges collection art into a film", () => {
    mk({ "Movies/Batman (1989)": [], "Movies/Batman": ["poster.jpg"] })
    const cands = findCandidates(lib("Movies"), "Movies", new Set(["Batman (1989)", "Batman"]),
      new Set(["Batman (1989)"]), new Map([["Batman", "Batman"]]))
    expect(cands.filter((c) => c.reason === "misplaced")).toEqual([])
  })

  it("moves a collection poster to the folder Kometa reads", () => {
    mk({
      "Movies/Mission: Impossible": ["poster.png"],
      "Movies/Monsters, Inc.": ["poster.png"],
      "Movies/Monsters, Inc": [],
    })
    const colls = new Map([["Mission Impossible", "Mission: Impossible"], ["Monsters, Inc", "Monsters, Inc."]])
    const cands = findCandidates(lib("Movies"), "Movies", new Set(["Monsters, Inc"]), new Set(), colls)
    expect(new Set(pick(cands).map((x) => x.join("|")))).toEqual(new Set([
      "Mission Impossible|misplaced|Mission: Impossible", "Monsters, Inc|misplaced|Monsters, Inc.",
    ]))
    const r = merge(libs("Movies"), [{ lib: "Movies", folder: "Mission Impossible" }, { lib: "Movies", folder: "Monsters, Inc" }], cands)
    expect(r.failed).toEqual([])
    expect(existsSync(lib("Movies/Mission Impossible/poster.png"))).toBe(true)
    expect(existsSync(lib("Movies/Monsters, Inc/poster.png"))).toBe(true)
    expect(existsSync(lib("Movies/Mission: Impossible"))).toBe(false)
    expect(existsSync(lib("Movies/Monsters, Inc."))).toBe(false)
  })

  it("flags an empty look-alike of the Plex folder as a duplicate", () => {
    mk({
      "Movies/Howls Moving Castle (2004)": ["poster.png"],
      "Movies/Howl's Moving Castle (2004)": [],
      "Movies/Dune (1984)": [],
      "Movies/Dune (2021)": ["poster.jpg"],
    })
    const plex = new Set(["Howls Moving Castle (2004)", "Dune (2021)", "Dune (1984)"])
    const used = new Set([...plex, "Howl's Moving Castle (2004)"])
    const cands = findCandidates(lib("Movies"), "Movies", used, plex)
    expect(pick(cands)).toEqual([["Howl's Moving Castle (2004)", "empty", null]])
    expect(cands[0]!.detail).toContain("Howls Moving Castle (2004)")
  })

  it("pairs & with and", () => {
    mk({ "Anime/Love Death and Robots (2019)": [], "Anime/Love, Death & Robots": ["poster.png", "Season01.png"] })
    const cands = findCandidates(lib("Anime"), "Anime",
      new Set(["Love Death and Robots (2019)", "Love, Death & Robots"]), new Set(["Love Death and Robots (2019)"]))
    expect(pick(cands)).toEqual([["Love Death and Robots (2019)", "misplaced", "Love, Death & Robots"]])
  })

  it("flags a same-title folder with posters as a duplicate", () => {
    mk({
      "TV Shows/From (2022)": ["poster.png"], "TV Shows/FROM (2022)": ["poster.png"],
      "TV Shows/Thunderbolts (2025)": ["poster.png"], "TV Shows/Thunderbolts* (2025)": ["poster.png"],
      "TV Shows/Alien": ["poster.png"], "TV Shows/Alien (1979)": ["poster.png"],
    })
    const names = ["From (2022)", "FROM (2022)", "Thunderbolts (2025)", "Thunderbolts* (2025)", "Alien", "Alien (1979)"]
    const cands = findCandidates(lib("TV Shows"), "TV Shows", new Set(names),
      new Set(["From (2022)", "Thunderbolts* (2025)", "Alien (1979)"]), new Map([["Alien", "Alien"]]))
    expect(pick(cands).sort()).toEqual([["FROM (2022)", "duplicate", null], ["Thunderbolts (2025)", "duplicate", null]])
  })

  it("pairs a doubled-year media folder with its single-year twin", () => {
    mk({ "TV Shows/Alice in Borderland 2020 (2020)": ["poster.png"], "TV Shows/Alice in Borderland (2020)": ["poster.png"] })
    const names = ["Alice in Borderland 2020 (2020)", "Alice in Borderland (2020)"]
    const cands = findCandidates(lib("TV Shows"), "TV Shows", new Set(names), new Set(["Alice in Borderland 2020 (2020)"]))
    expect(pick(cands)).toEqual([["Alice in Borderland (2020)", "duplicate", null]])
  })

  it("merges doubled-year media folders that are empty", () => {
    mk({ "Anime/Kingdom 2012 (2012)": [], "Anime/Kingdom (2012)": ["poster.png", "Season01.png"] })
    const cands = findCandidates(lib("Anime"), "Anime", new Set(["Kingdom 2012 (2012)", "Kingdom (2012)"]),
      new Set(["Kingdom 2012 (2012)"]))
    expect(pick(cands)).toEqual([["Kingdom 2012 (2012)", "misplaced", "Kingdom (2012)"]])
  })
})

describe("used folders and missing folders", () => {
  const titles: PlexTitle[] = [
    { title: "Dune", year: 2021, folders: ["Dune (2021)"] },
    { title: "Howl's Moving Castle", year: 2004, folders: ["Howls Moving Castle (2004)"] },
    { title: "Heat", year: 1995, folders: ["Heat (1995)"] },
    { title: "Ajin", year: 2016, folders: ["Ajin (2016)"] },
  ]

  it("marks every folder a title could use", () => {
    mk({ "Movies/Dune (2021)": ["poster.jpg"], "Movies/Howl's Moving Castle (2004)": [], "Movies/Batman": ["poster.jpg"] })
    const used = usedFolders(scanLibrary(lib("Movies")), titles, ["Batman"])
    expect([...used].sort()).toEqual(["Batman", "Dune (2021)", "Howl's Moving Castle (2004)"])
    expect([...plexFolderNames(titles)]).toContain("Howls Moving Castle (2004)")
    expect(collectionFolders(["Mission: Impossible"]).get("Mission Impossible")).toBe("Mission: Impossible")
  })

  it("creates a folder only for titles with none, named after the media folder", () => {
    mk({ "Movies/Dune (2021)": ["poster.jpg"], "Movies/Ajin": ["poster.png"] })
    const missing = missingFolders(scanLibrary(lib("Movies")), titles, ["Mission: Impossible", "Dune"])
    expect(missing).toEqual([
      { folder: "Heat (1995)", kind: "title" },
      { folder: "Howls Moving Castle (2004)", kind: "title" },
      { folder: "Dune", kind: "collection" },
      { folder: "Mission Impossible", kind: "collection" },
    ])
  })

  it("skips a title whose folder exists under a look-alike name", () => {
    mk({ "Movies/Howl's Moving Castle (2004)": ["poster.png"] })
    const missing = missingFolders(scanLibrary(lib("Movies")), [titles[1]!], [])
    expect(missing).toEqual([])
  })

  it("skips titles Plex reports no media folder for, and odd names", () => {
    const missing = missingFolders(scanLibrary(lib("Movies")), [
      { title: "Nowhere", year: 2000, folders: [] },
      { title: "Dots", year: null, folders: [".."] },
    ], [])
    expect(missing).toEqual([])
  })
})
