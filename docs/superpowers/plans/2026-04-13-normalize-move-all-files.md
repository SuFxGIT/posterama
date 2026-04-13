# normalize MERGE pass — move all files Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the poster-only file move in the normalize MERGE pass with a general move-all-files strategy, using extension-agnostic conflict detection for images and exact-filename detection for other files.

**Architecture:** Add `_partitionDirFiles` helper to `lib/normalize.ts` that partitions a directory's direct-child files into image stems and other filenames. Replace the `POSTER_FILENAMES`-based conflict/move block in the MERGE pass with calls to this helper. Remove the now-dead `POSTER_FILENAMES` import and its mock in the test file.

**Tech Stack:** TypeScript, Node.js `fs`/`path`, Vitest

---

## File Map

| File | Change |
|------|--------|
| `lib/normalize.ts` | Add `_partitionDirFiles` helper; update MERGE pass; remove `POSTER_FILENAMES` import; add `extname`, `basename` to path import |
| `lib/__tests__/normalize.test.ts` | Add `_partitionDirFiles` unit tests; rewrite two existing merge-pass tests; delete one obsolete test; add five new merge-pass integration tests; remove `vi.mock("@/lib/posters", ...)` and `_partitionDirFiles` import |

---

### Task 1: `_partitionDirFiles` helper + unit tests

**Skills:** `verification-before-completion`

**Files:**
- Modify: `lib/normalize.ts` (top of file — after existing helpers, before `normalizeFolders`)
- Modify: `lib/__tests__/normalize.test.ts`

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `superpowers:verification-before-completion`

- [ ] **Step 2: Write the failing unit tests**

In `lib/__tests__/normalize.test.ts`, add the following after the existing `_isSafeToNormalize` describe block and before the `normalizeFolders` describe blocks. Also add `_partitionDirFiles` to the import line:

```ts
import { normalizeFolders, _normalizeTitle, _jaroWinkler, _isSafeToNormalize, _partitionDirFiles } from "@/lib/normalize"
```

New describe block:

```ts
// ---------------------------------------------------------------------------
// _partitionDirFiles
// ---------------------------------------------------------------------------

describe("_partitionDirFiles", () => {
  function makeDirent(name: string, isFile = true) {
    return { name, isFile: () => isFile, isDirectory: () => !isFile }
  }

  it("classifies a .jpg as an image stem", () => {
    vi.mocked(fs.readdirSync).mockReturnValue([makeDirent("poster.jpg")] as any)
    const result = _partitionDirFiles("/some/dir")
    expect(result.imageStems).toEqual(new Map([["poster", "poster.jpg"]]))
    expect(result.otherFiles).toEqual(new Set())
  })

  it("classifies a .webp as an image stem", () => {
    vi.mocked(fs.readdirSync).mockReturnValue([makeDirent("Season01.webp")] as any)
    const result = _partitionDirFiles("/some/dir")
    expect(result.imageStems).toEqual(new Map([["Season01", "Season01.webp"]]))
    expect(result.otherFiles).toEqual(new Set())
  })

  it("classifies a .json as an other file", () => {
    vi.mocked(fs.readdirSync).mockReturnValue([makeDirent("meta.json")] as any)
    const result = _partitionDirFiles("/some/dir")
    expect(result.imageStems).toEqual(new Map())
    expect(result.otherFiles).toEqual(new Set(["meta.json"]))
  })

  it("handles a mixed directory", () => {
    vi.mocked(fs.readdirSync).mockReturnValue([
      makeDirent("poster.jpg"),
      makeDirent("Season01.webp"),
      makeDirent("meta.json"),
    ] as any)
    const result = _partitionDirFiles("/some/dir")
    expect(result.imageStems).toEqual(new Map([["poster", "poster.jpg"], ["Season01", "Season01.webp"]]))
    expect(result.otherFiles).toEqual(new Set(["meta.json"]))
  })

  it("ignores subdirectory entries", () => {
    vi.mocked(fs.readdirSync).mockReturnValue([makeDirent("Season 1", false)] as any)
    const result = _partitionDirFiles("/some/dir")
    expect(result.imageStems).toEqual(new Map())
    expect(result.otherFiles).toEqual(new Set())
  })

  it("returns empty collections for an empty directory", () => {
    vi.mocked(fs.readdirSync).mockReturnValue([] as any)
    const result = _partitionDirFiles("/some/dir")
    expect(result.imageStems).toEqual(new Map())
    expect(result.otherFiles).toEqual(new Set())
  })
})
```

- [ ] **Step 3: Run tests to verify they fail**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -20
```

Expected: failures referencing `_partitionDirFiles` not exported.

- [ ] **Step 4: Add `_partitionDirFiles` to `lib/normalize.ts`**

First, update the `"path"` import to add `extname` and `basename`:

```ts
import { join, extname, basename } from "path"
```

Then add the helper after the `_isSafeToNormalize` function and before the `NormalizeResult` type:

```ts
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"])

/** Exported for testing only — prefixed to discourage external use. */
export function _partitionDirFiles(dirPath: string): {
  imageStems: Map<string, string>   // stem → filename  (e.g. "poster" → "poster.jpg")
  otherFiles: Set<string>           // full filename    (e.g. "meta.json")
} {
  const imageStems = new Map<string, string>()
  const otherFiles = new Set<string>()
  const entries = readdirSync(dirPath, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const ext = extname(entry.name).toLowerCase()
    if (IMAGE_EXTENSIONS.has(ext)) {
      imageStems.set(basename(entry.name, ext), entry.name)
    } else {
      otherFiles.add(entry.name)
    }
  }
  return { imageStems, otherFiles }
}
```

- [ ] **Step 5: Run tests to verify they pass**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -20
```

Expected: all pre-existing tests still pass, all 6 new `_partitionDirFiles` tests pass.

- [ ] **Step 6: Commit**

```bash
cd /mnt/user/projects/git/posterama && git add lib/normalize.ts lib/__tests__/normalize.test.ts && git commit -m "feat: add _partitionDirFiles helper with unit tests"
```

---

### Task 2: Update MERGE pass + remove dead code

**Skills:** `verification-before-completion`

**Files:**
- Modify: `lib/normalize.ts` (MERGE pass block)
- Modify: `lib/__tests__/normalize.test.ts` (existing merge-pass tests + new integration tests)

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `superpowers:verification-before-completion`

- [ ] **Step 2: Write the new and updated integration tests first**

**2a. Remove the `vi.mock("@/lib/posters", ...)` block** (lines ~40-42 in the test file):

```ts
// DELETE this entire block:
vi.mock("@/lib/posters", () => ({
  POSTER_FILENAMES: ["poster.jpg", "poster.jpeg", "poster.png", "poster.webp"],
}))
```

**2b. Rewrite the existing `"moves poster from stale to canonical"` test** (in the `normalizeFolders — merge pass` describe block).

The key change: `_partitionDirFiles` now calls `readdirSync(dirPath, { withFileTypes: true })` to discover files, so we mock `readdirSync` with `Dirent`-like objects instead of mocking `existsSync` per-filename. The `existsSync` mock only needs to cover directory presence checks (orphan check + safety guard).

Replace the existing test with:

```ts
it("moves poster from stale to canonical, deletes stale dir and DB row", async () => {
  mockSelect([FOLDER])
  const rows = [
    { folderId: "f1", title: "Ready or Not (2019)", tmdbId: 503919, mediaType: "movie", matchSource: "search", matchedAt: 1000 },
    { folderId: "f1", title: "Ready or Not",        tmdbId: 503919, mediaType: "movie", matchSource: "plex",   matchedAt: 2000 },
  ]
  mockSelect(rows)
  vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Ready or Not": 503919 })

  // Both dirs exist on disk (not orphaned)
  vi.mocked(fs.existsSync).mockImplementation((p: any) => {
    if (String(p) === "/media/movies/Ready or Not (2019)") return true
    if (String(p) === "/media/movies/Ready or Not") return true
    return false
  })

  function makeDirent(name: string) {
    return { name, isFile: () => true, isDirectory: () => false }
  }

  vi.mocked(fs.readdirSync).mockImplementation((p: any, opts: any) => {
    if (opts?.withFileTypes) {
      // _partitionDirFiles calls: stale dir has poster.jpg, canonical dir has none
      if (String(p) === "/media/movies/Ready or Not (2019)") return [makeDirent("poster.jpg")] as any
      if (String(p) === "/media/movies/Ready or Not") return [] as any
    }
    // post-move empty check (no withFileTypes)
    return [] as any
  })

  mockDelete()
  mockInsert()

  const result = await normalizeFolders()
  expect(fs.copyFileSync).toHaveBeenCalledWith(
    "/media/movies/Ready or Not (2019)/poster.jpg",
    "/media/movies/Ready or Not/poster.jpg"
  )
  expect(fs.unlinkSync).toHaveBeenCalledWith("/media/movies/Ready or Not (2019)/poster.jpg")
  expect(fs.rmdirSync).toHaveBeenCalledWith("/media/movies/Ready or Not (2019)", { recursive: true })
  expect(refreshFolderStats).toHaveBeenCalledWith("f1")
  expect(result.merged).toBe(1)
  expect(result.conflicts).toBe(0)
})
```

**2c. Rewrite the existing `"counts conflict when both canonical and stale have poster"` test:**

```ts
it("counts conflict when both canonical and stale have poster", async () => {
  mockSelect([FOLDER])
  const rows = [
    { folderId: "f1", title: "Dir A", tmdbId: 1, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
    { folderId: "f1", title: "Dir B", tmdbId: 1, mediaType: "movie", matchSource: "plex", matchedAt: 2000 },
  ]
  mockSelect(rows)
  vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Dir A": 1 })

  // Both dirs exist on disk
  vi.mocked(fs.existsSync).mockReturnValue(true)

  function makeDirent(name: string) {
    return { name, isFile: () => true, isDirectory: () => false }
  }

  vi.mocked(fs.readdirSync).mockImplementation((p: any, opts: any) => {
    if (opts?.withFileTypes) {
      // Both dirs have poster.jpg → same stem → conflict
      return [makeDirent("poster.jpg")] as any
    }
    return [] as any
  })

  const result = await normalizeFolders()
  expect(fs.copyFileSync).not.toHaveBeenCalled()
  expect(result.conflicts).toBe(1)
  expect(result.merged).toBe(0)
})
```

**2d. Delete the `"skips stale dir when files remain after removing poster"` test entirely.** This scenario cannot occur under the new logic — `_partitionDirFiles` picks up all files and moves them.

**2e. Add new integration tests** (at the end of the `normalizeFolders — merge pass` describe block):

```ts
it("counts conflict when stale has poster.jpg and canonical has poster.png (same stem, different ext)", async () => {
  mockSelect([FOLDER])
  const rows = [
    { folderId: "f1", title: "Dir A", tmdbId: 2, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
    { folderId: "f1", title: "Dir B", tmdbId: 2, mediaType: "movie", matchSource: "plex", matchedAt: 2000 },
  ]
  mockSelect(rows)
  vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Dir A": 2 })
  vi.mocked(fs.existsSync).mockReturnValue(true)

  function makeDirent(name: string) {
    return { name, isFile: () => true, isDirectory: () => false }
  }

  vi.mocked(fs.readdirSync).mockImplementation((p: any, opts: any) => {
    if (!opts?.withFileTypes) return [] as any
    if (String(p).endsWith("Dir A")) return [makeDirent("poster.png")] as any  // canonical
    return [makeDirent("poster.jpg")] as any  // stale
  })

  const result = await normalizeFolders()
  expect(fs.copyFileSync).not.toHaveBeenCalled()
  expect(result.conflicts).toBe(1)
})

it("counts conflict when stale has Season01.jpg and canonical has Season01.webp (same stem)", async () => {
  mockSelect([FOLDER])
  const rows = [
    { folderId: "f1", title: "Dir A", tmdbId: 3, mediaType: "tv", matchSource: "plex", matchedAt: 1000 },
    { folderId: "f1", title: "Dir B", tmdbId: 3, mediaType: "tv", matchSource: "plex", matchedAt: 2000 },
  ]
  mockSelect(rows)
  vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Dir A": 3 })
  vi.mocked(fs.existsSync).mockReturnValue(true)

  function makeDirent(name: string) {
    return { name, isFile: () => true, isDirectory: () => false }
  }

  vi.mocked(fs.readdirSync).mockImplementation((p: any, opts: any) => {
    if (!opts?.withFileTypes) return [] as any
    if (String(p).endsWith("Dir A")) return [makeDirent("Season01.webp")] as any
    return [makeDirent("Season01.jpg")] as any
  })

  const result = await normalizeFolders()
  expect(fs.copyFileSync).not.toHaveBeenCalled()
  expect(result.conflicts).toBe(1)
})

it("counts conflict when stale and canonical share an exact non-image filename", async () => {
  mockSelect([FOLDER])
  const rows = [
    { folderId: "f1", title: "Dir A", tmdbId: 4, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
    { folderId: "f1", title: "Dir B", tmdbId: 4, mediaType: "movie", matchSource: "plex", matchedAt: 2000 },
  ]
  mockSelect(rows)
  vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Dir A": 4 })
  vi.mocked(fs.existsSync).mockReturnValue(true)

  function makeDirent(name: string) {
    return { name, isFile: () => true, isDirectory: () => false }
  }

  vi.mocked(fs.readdirSync).mockImplementation((p: any, opts: any) => {
    if (!opts?.withFileTypes) return [] as any
    return [makeDirent("meta.json")] as any  // both dirs have meta.json
  })

  const result = await normalizeFolders()
  expect(fs.copyFileSync).not.toHaveBeenCalled()
  expect(result.conflicts).toBe(1)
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

  function makeDirent(name: string) {
    return { name, isFile: () => true, isDirectory: () => false }
  }

  vi.mocked(fs.readdirSync).mockImplementation((p: any, opts: any) => {
    if (!opts?.withFileTypes) return [] as any
    if (String(p).endsWith("Dir A")) return [makeDirent("meta.yml")] as any
    return [makeDirent("meta.json")] as any
  })

  mockDelete()

  const result = await normalizeFolders()
  expect(fs.copyFileSync).toHaveBeenCalledWith(
    expect.stringContaining("Dir B/meta.json"),
    expect.stringContaining("Dir A/meta.json")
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
  vi.mocked(fs.existsSync).mockImplementation((p: any) => {
    if (String(p) === "/media/movies/Show A") return true
    if (String(p) === "/media/movies/Show A (2021)") return true
    return false
  })

  function makeDirent(name: string) {
    return { name, isFile: () => true, isDirectory: () => false }
  }

  vi.mocked(fs.readdirSync).mockImplementation((p: any, opts: any) => {
    if (!opts?.withFileTypes) return [] as any  // post-move empty check
    if (String(p).endsWith("Show A (2021)")) return [makeDirent("poster.jpg"), makeDirent("Season01.webp")] as any
    return [] as any  // canonical has no files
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
  expect(fs.rmdirSync).toHaveBeenCalledWith("/media/movies/Show A (2021)", { recursive: true })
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
  vi.mocked(fs.readdirSync).mockReturnValue([] as any)

  mockDelete()

  const result = await normalizeFolders()
  expect(fs.copyFileSync).not.toHaveBeenCalled()
  expect(fs.rmdirSync).toHaveBeenCalledWith(expect.stringContaining("Dir B"), { recursive: true })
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

  function makeDirent(name: string, isFile = true) {
    return { name, isFile: () => isFile, isDirectory: () => !isFile }
  }

  vi.mocked(fs.readdirSync).mockImplementation((p: any, opts: any) => {
    if (opts?.withFileTypes) return [] as any  // no files to move
    // post-move check: subdir remains
    return [{ name: "Extras" }] as any
  })

  const result = await normalizeFolders()
  expect(fs.rmdirSync).not.toHaveBeenCalled()
  expect(result.merged).toBe(0)
  expect(result.skipped).toBe(0)
  expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
    expect.objectContaining({ msg: "normalize_stale_not_empty" })
  )
})
```

Note: `logger` must be imported at the top of the test file. Check if it is already imported; if not, add:
```ts
import { logger } from "@/lib/logger"
```

- [ ] **Step 3: Run tests to verify new tests fail (and existing tests still pass)**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -20
```

Expected: the newly added integration tests fail; the updated existing tests also fail because `existsSync` still drives the merge pass logic.

- [ ] **Step 4: Update the MERGE pass in `lib/normalize.ts`**

Replace the `canonicalHasPoster` / `stalePosterFilename` / `staleHasPoster` block (the 20-line block after the `_isSafeToNormalize` call in the MERGE pass stale-dir loop) with:

```ts
const staleFiles = _partitionDirFiles(stalePath)
const canonicalFiles = _partitionDirFiles(canonicalPath)

const hasConflict =
  [...staleFiles.imageStems.keys()].some((stem) => canonicalFiles.imageStems.has(stem)) ||
  [...staleFiles.otherFiles].some((f) => canonicalFiles.otherFiles.has(f))

if (hasConflict) {
  conflicts++
  logger.info({
    msg: "normalize_conflict",
    folderId: folder.id,
    tmdbId,
    canonical: canonicalDirName,
    stale: staleDir,
  })
  continue
}

for (const filename of [...staleFiles.imageStems.values(), ...staleFiles.otherFiles]) {
  copyFileSync(join(stalePath, filename), join(canonicalPath, filename))
  unlinkSync(join(stalePath, filename))
}
```

The `remaining` / `rmdirSync` / DB-delete block below it is unchanged.

- [ ] **Step 5: Remove the dead `POSTER_FILENAMES` import from `lib/normalize.ts`**

Delete this line from the imports section:

```ts
import { POSTER_FILENAMES } from "@/lib/posters"
```

- [ ] **Step 6: Run all tests**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run 2>&1 | tail -20
```

Expected: all tests pass.

- [ ] **Step 7: Typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | tail -10
```

Expected: no errors.

- [ ] **Step 8: Commit**

```bash
cd /mnt/user/projects/git/posterama && git add lib/normalize.ts lib/__tests__/normalize.test.ts && git commit -m "feat: normalize MERGE pass moves all files with extension-agnostic conflict detection"
```
