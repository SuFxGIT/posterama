# normalize MERGE pass — conflict quarantine Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: ✅ Implemented**

**Goal:** Replace the early-exit conflict skip in the normalize MERGE pass with a per-file strategy that moves conflicting files to a trash quarantine directory and non-conflicting files to canonical, then always cleans up the stale dir.

**Architecture:** Add `TRASH_DIR` to `lib/constants.ts`. In `normalizeFolders()`, generate a single `runId = nanoid()` at entry. Replace the `hasConflict` pre-scan + early `continue` in the stale-dir loop with a per-file dispatch: conflicting files go to `/config/trash/<folderId>/<staleDirName>-<runId>/`, non-conflicting files go to canonical. `conflicts++` and the WARN log fire after the loop if any conflict occurred. The post-move `rmdirSync` + DB-delete path runs unconditionally as before.

**Tech Stack:** TypeScript, Node.js `fs`, `nanoid`, Vitest

---

## File Map

| File | Change |
|------|--------|
| `lib/constants.ts` | Add `TRASH_DIR` export |
| `lib/normalize.ts` | Import `TRASH_DIR` + `nanoid`; generate `runId`; replace conflict block with per-file dispatch; update `NormalizeResult.conflicts` comment |
| `lib/__tests__/normalize.test.ts` | Mock `nanoid`; delete 4 old conflict tests; update 1 existing test; add 4 new tests |

---

### Task 1: constants + MERGE pass rewrite + tests

**Skills:** `verification-before-completion`

**Files:**
- Modify: `lib/constants.ts`
- Modify: `lib/normalize.ts`
- Modify: `lib/__tests__/normalize.test.ts`

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `superpowers:verification-before-completion`

- [ ] **Step 2: Add `TRASH_DIR` to `lib/constants.ts`**

Append to the file:

```ts
export const TRASH_DIR = process.env.TRASH_PATH ?? "/config/trash"
```

The file should now read:

```ts
export const ASSETS_ROOT = process.env.ASSETS_PATH ?? "/assets"
export const THUMBS_DIR = process.env.THUMBS_PATH ?? "/config/thumbs"
export const TMDB_POSTER_BASE = "https://image.tmdb.org/t/p/w92"
export const TRASH_DIR = process.env.TRASH_PATH ?? "/config/trash"
```

- [ ] **Step 3: Write the failing tests first**

In `lib/__tests__/normalize.test.ts`:

**3a. Add `nanoid` mock** at the top of the file alongside the other `vi.mock` blocks (before the import statements):

```ts
vi.mock("nanoid", () => ({
  nanoid: vi.fn(() => "testrunid"),
}))
```

**3b. Delete these 4 tests** from the `normalizeFolders — merge pass` describe block:

- `"counts conflict when both canonical and stale have poster"`
- `"counts conflict when stale has poster.jpg and canonical has poster.png (same stem, different ext)"`
- `"counts conflict when stale has Season01.jpg and canonical has Season01.webp (same stem)"`
- `"counts conflict when stale and canonical share an exact non-image filename"`

**3c. Update the existing `"does NOT conflict when stale has meta.json and canonical has meta.yml (different filenames)"` test** — add a `mkdirSync` assertion to confirm no trash dir was created:

```ts
it("does NOT conflict when stale has meta.json and canonical has meta.yml (different filenames)", async () => {
  mockSelect([FOLDER])
  const rows = [
    { folderId: "f1", title: "Dir A", tmdbId: 5, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
    { folderId: "f1", title: "Dir B", tmdbId: 5, mediaType: "movie", matchSource: "plex", matchedAt: 2000 },
  ]
  mockSelect(rows)
  vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Dir A": 5 })
  vi.mocked(fs.existsSync).mockReturnValue(true)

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
  expect(fs.mkdirSync).not.toHaveBeenCalledWith(
    expect.stringContaining("trash"),
    expect.anything()
  )
  expect(result.merged).toBe(1)
  expect(result.conflicts).toBe(0)
})
```

**3d. Add 4 new tests** at the end of the `normalizeFolders — merge pass` describe block:

```ts
it("trashes conflicting poster, moves non-conflicting Season01, merges stale dir", async () => {
  mockSelect([FOLDER])
  const rows = [
    { folderId: "f1", title: "Show A",        tmdbId: 10, mediaType: "tv", matchSource: "plex",   matchedAt: 1000 },
    { folderId: "f1", title: "Show A (2021)", tmdbId: 10, mediaType: "tv", matchSource: "search", matchedAt: 2000 },
  ]
  mockSelect(rows)
  vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Show A": 10 })

  vi.mocked(fs.existsSync).mockImplementation((p: any) => {
    if (String(p) === "/media/movies/Show A") return true
    if (String(p) === "/media/movies/Show A (2021)") return true
    return false
  })

  vi.mocked(fs.readdirSync).mockImplementation((p: any, opts: any) => {
    if (!opts?.withFileTypes) return [] as any
    // canonical has poster.jpg; stale has poster.jpg (conflict) + Season01.webp (no conflict)
    if (String(p).endsWith("Show A (2021)")) return [makeDirent("poster.jpg"), makeDirent("Season01.webp")] as any
    return [makeDirent("poster.jpg")] as any  // canonical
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
  expect(fs.rmdirSync).toHaveBeenCalledWith("/media/movies/Show A (2021)", { recursive: true })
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

  vi.mocked(fs.readdirSync).mockImplementation((p: any, opts: any) => {
    if (!opts?.withFileTypes) return [] as any
    return [makeDirent("poster.jpg")] as any  // both dirs have poster.jpg
  })

  mockDelete()

  const result = await normalizeFolders()
  expect(fs.copyFileSync).toHaveBeenCalledWith(
    expect.stringContaining("Dir B/poster.jpg"),
    expect.stringContaining("trash/f1/Dir B-testrunid/poster.jpg")
  )
  expect(fs.rmdirSync).toHaveBeenCalledWith(expect.stringContaining("Dir B"), { recursive: true })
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

  vi.mocked(fs.readdirSync).mockImplementation((p: any, opts: any) => {
    if (!opts?.withFileTypes) return [] as any
    if (String(p).endsWith("Dir B")) return [makeDirent("poster.jpg")] as any
    return [] as any  // canonical has no files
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
  expect(fs.rmdirSync).toHaveBeenCalledWith(expect.stringContaining("Dir B"), { recursive: true })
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

  vi.mocked(fs.readdirSync).mockImplementation((p: any, opts: any) => {
    if (!opts?.withFileTypes) return [] as any
    return [makeDirent("poster.jpg")] as any  // both dirs have poster.jpg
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
```

- [ ] **Step 4: Run tests to verify the 4 new tests fail**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -30
```

Expected: the 4 new tests fail (implementation unchanged); all other tests pass.

- [ ] **Step 5: Update `lib/normalize.ts`**

**5a. Add imports** — `TRASH_DIR` from constants and `nanoid`:

```ts
import { TRASH_DIR } from "@/lib/constants"
import { nanoid } from "nanoid"
```

**5b. Add `runId` at `normalizeFolders()` entry** — right after the opening of the function, before `const folders = ...`:

```ts
const runId = nanoid()
```

**5c. Replace the conflict block** — locate this block in the stale-dir loop (after the `_isSafeToNormalize` call):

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

Replace it with:

```ts
          const staleFiles = _partitionDirFiles(stalePath)
          const canonicalFiles = _partitionDirFiles(canonicalPath)

          const trashDestDir = join(TRASH_DIR, folder.id, `${staleDir}-${runId}`)
          let hadConflict = false

          for (const filename of [...staleFiles.imageStems.values(), ...staleFiles.otherFiles]) {
            const isConflict =
              (staleFiles.imageStems.has(basename(filename, extname(filename))) &&
                canonicalFiles.imageStems.has(basename(filename, extname(filename)))) ||
              (staleFiles.otherFiles.has(filename) && canonicalFiles.otherFiles.has(filename))

            if (isConflict) {
              if (!hadConflict) mkdirSync(trashDestDir, { recursive: true })
              copyFileSync(join(stalePath, filename), join(trashDestDir, filename))
              unlinkSync(join(stalePath, filename))
              hadConflict = true
            } else {
              copyFileSync(join(stalePath, filename), join(canonicalPath, filename))
              unlinkSync(join(stalePath, filename))
            }
          }

          if (hadConflict) {
            conflicts++
            logger.warn({
              msg: "normalize_conflict",
              folderId: folder.id,
              tmdbId,
              canonical: canonicalDirName,
              stale: staleDir,
              trash: trashDestDir,
            })
          }
```

**5d. Update the `NormalizeResult.conflicts` comment**:

```ts
  conflicts: number   // stale dirs that had at least one conflict (files moved to trash; dir still merged)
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
cd /mnt/user/projects/git/posterama && git add lib/constants.ts lib/normalize.ts lib/__tests__/normalize.test.ts && git commit -m "feat: normalize MERGE pass quarantines conflicting files to trash instead of skipping"
```
