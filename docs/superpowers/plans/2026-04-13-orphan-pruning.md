# Orphan Row Pruning + Destructive Full Resync Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: ✅ Implemented**

**Goal:** Eliminate orphaned `posterMatches` rows (DB row exists, disk dir does not) and make `library-resync` truly destructive so an interrupted run can be cleanly resumed by a quick sync.

**Architecture:** Three targeted edits across two files: (1) normalize MERGE + RENAME passes detect missing dirs and prune the DB row instead of crashing; (2) `syncFolder` prunes non-manual orphans before processing; (3) `syncAllFolders(force=true)` deletes all non-manual rows upfront before the loop.

**Tech Stack:** TypeScript, Drizzle ORM (better-sqlite3), Vitest

---

## File Map

| File | Change |
|------|--------|
| `lib/normalize.ts` | Add `pruned` to `NormalizeResult`; orphan check in MERGE pass; orphan check in RENAME pass |
| `lib/sync.ts` | Add `and`, `ne` to drizzle imports; orphan pruning in `syncFolder`; destructive delete in `syncAllFolders` |
| `lib/__tests__/normalize.test.ts` | Add tests: orphan pruned in MERGE pass, orphan pruned in RENAME pass, `pruned` in result |
| `lib/__tests__/sync.test.ts` | New file: tests for `syncFolder` orphan pruning and `syncAllFolders` destructive mode |

---

## Task 1: `NormalizeResult.pruned` + MERGE pass orphan check

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/normalize.ts`
- Test: `lib/__tests__/normalize.test.ts`

- [ ] **Step 1: Load skills**

  Read the following skill in full:
  - `.agents/skills/drizzle-orm/SKILL.md`

- [ ] **Step 2: Write failing tests**

  Add to `lib/__tests__/normalize.test.ts` inside a new `describe("normalizeFolders — orphan pruning", ...)` block.

  The existing test mock helpers (`mockSelect`, `mockDelete`, `mockInsert`, `FOLDER`, `SETTINGS`) are already defined at module scope in that file — do not redefine them.

  Also update **all** existing test assertions that check `result` with `toEqual` to include `pruned: 0` (they will fail once `NormalizeResult` gains the new field).

  ```ts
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
      vi.mocked(fs.existsSync).mockImplementation((p: any) => {
        if (String(p).endsWith("Canonical")) return true
        if (String(p) === "/media/movies/Stale (2019)") return false
        return false
      })
      mockDelete()

      const result = await normalizeFolders()
      expect(result.pruned).toBe(1)
      expect(result.skipped).toBe(0)
      expect(result.merged).toBe(0)
      expect(fs.rmdirSync).not.toHaveBeenCalled()
    })
  })
  ```

- [ ] **Step 3: Run tests to verify they fail**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -30
  ```

  Expected: failures on `pruned` field missing + the `toEqual` assertions for existing tests.

- [ ] **Step 4: Add `pruned` to `NormalizeResult` type**

  In `lib/normalize.ts`, change:

  ```ts
  export type NormalizeResult = {
    renamed: number     // single dirs renamed to match Plex canonical name
    merged: number      // stale dirs successfully merged into canonical
    skipped: number     // dirs/groups skipped due to errors
    conflicts: number   // stale dirs skipped because both dirs have a poster
  }
  ```

  To:

  ```ts
  export type NormalizeResult = {
    renamed: number     // single dirs renamed to match Plex canonical name
    merged: number      // stale dirs successfully merged into canonical
    skipped: number     // dirs/groups skipped due to errors
    conflicts: number   // stale dirs skipped because both dirs have a poster
    pruned: number      // orphaned DB rows deleted (dir no longer on disk)
  }
  ```

- [ ] **Step 5: Initialise `pruned` counter + update return**

  After `let conflicts = 0` (line ~183), add:
  ```ts
  let pruned = 0
  ```

  Change the return statement (line ~396) from:
  ```ts
  return { renamed, merged, skipped, conflicts }
  ```
  to:
  ```ts
  return { renamed, merged, skipped, conflicts, pruned }
  ```

- [ ] **Step 6: Add orphan check to MERGE pass**

  In `lib/normalize.ts`, inside the `for (const staleDir of staleDirs)` loop, immediately after the `try {` opening (before the `_isSafeToNormalize` call), insert:

  ```ts
  const stalePath = join(folder.path, staleDir)
  if (!existsSync(stalePath)) {
    db.delete(posterMatches)
      .where(and(
        eq(posterMatches.folderId, folder.id),
        eq(posterMatches.title, staleDir)
      ))
      .run()
    logger.info({ msg: "normalize_orphan_pruned", folderId: folder.id, tmdbId, staleDir })
    pruned++
    continue
  }
  ```

  So the full stale-dir loop body now starts:

  ```ts
  for (const staleDir of staleDirs) {
    try {
      const stalePath = join(folder.path, staleDir)
      if (!existsSync(stalePath)) {
        db.delete(posterMatches)
          .where(and(
            eq(posterMatches.folderId, folder.id),
            eq(posterMatches.title, staleDir)
          ))
          .run()
        logger.info({ msg: "normalize_orphan_pruned", folderId: folder.id, tmdbId, staleDir })
        pruned++
        continue
      }
      if (!_isSafeToNormalize(staleDir, canonicalDirName, tmdbId, plexMap, folder.id)) { skipped++; continue }
      // ... rest of merge logic unchanged ...
  ```

- [ ] **Step 7: Run tests to verify they pass**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -30
  ```

  Expected: all tests pass.

- [ ] **Step 8: Commit**

  ```bash
  cd /mnt/user/projects/git/posterama && git add lib/normalize.ts lib/__tests__/normalize.test.ts && git commit -m "feat: prune orphaned stale dirs in normalize MERGE pass"
  ```

---

## Task 2: RENAME pass orphan check

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/normalize.ts`
- Test: `lib/__tests__/normalize.test.ts`

- [ ] **Step 1: Write failing test**

  Add inside the existing `describe("normalizeFolders — orphan pruning", ...)` block from Task 1:

  ```ts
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
  ```

- [ ] **Step 2: Run test to verify it fails**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -20
  ```

  Expected: new test fails (renameSync called or wrong pruned count).

- [ ] **Step 3: Add orphan check to RENAME pass**

  In `lib/normalize.ts`, inside the RENAME pass `try {` block, before the `_isSafeToNormalize` call:

  ```ts
  try {
    if (!existsSync(currentPath)) {
      db.delete(posterMatches)
        .where(and(
          eq(posterMatches.folderId, folder.id),
          eq(posterMatches.title, row.title)
        ))
        .run()
      logger.info({ msg: "normalize_orphan_pruned", folderId: folder.id, tmdbId, dir: row.title })
      pruned++
      continue
    }
    if (!_isSafeToNormalize(row.title, canonicalDirName, tmdbId, plexMap, folder.id)) continue
    renameSync(currentPath, canonicalPath)
    // ... rest of rename logic unchanged ...
  ```

  Note: `currentPath` is already computed just before the `try` block (`const currentPath = join(folder.path, row.title)`), so no new variable is needed.

- [ ] **Step 4: Run all normalize tests**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -20
  ```

  Expected: all tests pass.

- [ ] **Step 5: Commit**

  ```bash
  cd /mnt/user/projects/git/posterama && git add lib/normalize.ts lib/__tests__/normalize.test.ts && git commit -m "feat: prune orphaned dirs in normalize RENAME pass"
  ```

---

## Task 3: `syncFolder` orphan pruning

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/sync.ts`
- Create: `lib/__tests__/sync.test.ts`

- [ ] **Step 1: Write failing tests**

  Create `lib/__tests__/sync.test.ts`. Pattern follows `lib/__tests__/normalize.test.ts` (vi.mock at top, helpers defined at module scope, `// @vitest-environment node`).

  The test mocks `readdirSync` to return disk dirs and the DB `select` chain to return existing rows. It asserts that orphaned non-manual rows are deleted and manual rows are left alone.

  ```ts
  // @vitest-environment node
  import { vi, describe, it, expect, beforeEach } from "vitest"

  vi.mock("fs", () => ({
    readdirSync: vi.fn(),
  }))

  vi.mock("@/lib/db", () => ({
    db: {
      select: vi.fn(),
      delete: vi.fn(),
      insert: vi.fn(),
      transaction: vi.fn(),
    },
    getAssetFolderById: vi.fn(),
    getSettings: vi.fn(),
  }))

  vi.mock("@/lib/schema", () => ({
    assetFolders: {},
    posterMatches: {},
    mediaItems: {},
    parsePlexKeys: vi.fn(),
    plexCollections: {},
  }))

  vi.mock("@/lib/plex", () => ({
    fetchPlexTmdbMap: vi.fn(),
  }))

  vi.mock("@/lib/tmdb", () => ({
    TmdbConfigError: class TmdbConfigError extends Error {},
    searchMovies: vi.fn(),
    searchTv: vi.fn(),
    getMovieDetails: vi.fn(),
    getTvDetails: vi.fn(),
    findBestCollectionMatch: vi.fn(),
    findByImdbId: vi.fn(),
  }))

  vi.mock("@/lib/logger", () => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  }))

  vi.mock("@/lib/folder-stats", () => ({
    refreshFolderStats: vi.fn(),
  }))

  vi.mock("@/lib/utils", () => ({
    parseDirectoryTitle: vi.fn(),
  }))

  import { readdirSync } from "fs"
  import { db, getAssetFolderById, getSettings } from "@/lib/db"
  import { parsePlexKeys } from "@/lib/schema"
  import { fetchPlexTmdbMap } from "@/lib/plex"
  import { logger } from "@/lib/logger"
  import { syncFolder, syncAllFolders } from "@/lib/sync"

  const FOLDER = { id: "f1", path: "/media/movies", type: "movie", plexLibraryKeys: '["1"]' }
  const SETTINGS = { tmdbApiKey: "key123", plexUrl: "http://plex:32400", plexToken: "tok" }

  function mockSelect(returnValue: unknown) {
    const all = vi.fn().mockReturnValue(returnValue)
    const where = vi.fn().mockReturnValue({ all, get: vi.fn().mockReturnValue(returnValue) })
    const from = vi.fn().mockReturnValue({ where, all })
    vi.mocked(db.select).mockReturnValueOnce({ from } as any)
    return { from, where, all }
  }

  function mockDelete() {
    const run = vi.fn()
    const where = vi.fn().mockReturnValue({ run })
    vi.mocked(db.delete).mockReturnValue({ where } as any)
    return { where, run }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getSettings).mockReturnValue(SETTINGS as any)
    vi.mocked(getAssetFolderById).mockReturnValue(FOLDER as any)
    vi.mocked(parsePlexKeys).mockReturnValue(["1"])
    vi.mocked(fetchPlexTmdbMap).mockResolvedValue({})
  })

  describe("syncFolder — orphan pruning", () => {
    it("deletes non-manual DB rows whose dir is not on disk", async () => {
      // existingRows has two matched titles; only "Present Movie" exists on disk
      const existingRows = [
        { title: "Present Movie", matchSource: "plex" },
        { title: "Gone Movie",    matchSource: "search" },
      ]
      mockSelect(existingRows)
      mockSelect([]) // second db.select: plexCollections — always called by syncFolder
      vi.mocked(readdirSync).mockReturnValue([
        { name: "Present Movie", isDirectory: () => true },
      ] as any)
      const del = mockDelete()

      await syncFolder("f1", false)

      expect(del.where).toHaveBeenCalled()
      expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
        expect.objectContaining({ msg: "sync_orphans_pruned", folderId: "f1", count: 1 })
      )
    })

    it("does NOT delete manual rows even if their dir is missing from disk", async () => {
      const existingRows = [
        { title: "Manual Movie", matchSource: "manual" },
      ]
      mockSelect(existingRows)
      mockSelect([]) // second db.select: plexCollections — always called by syncFolder
      vi.mocked(readdirSync).mockReturnValue([] as any)
      const del = mockDelete()

      await syncFolder("f1", false)

      expect(del.where).not.toHaveBeenCalled()
    })
  })
  ```

- [ ] **Step 2: Run tests to verify they fail**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/sync.test.ts 2>&1 | tail -30
  ```

  Expected: tests fail (no orphan pruning logic yet).

- [ ] **Step 3: Update drizzle import in `sync.ts`**

  Change:
  ```ts
  import { eq } from "drizzle-orm"
  ```
  to:
  ```ts
  import { and, eq, ne } from "drizzle-orm"
  ```

- [ ] **Step 4: Add orphan pruning to `syncFolder`**

  In `lib/sync.ts`, after `existingRows` and `matchedSet`/`manualSet` are computed (after line ~105), add:

  ```ts
  // Prune orphaned non-manual rows (in DB but not on disk)
  const diskSet = new Set(allTitles)
  const orphanTitles = existingRows
    .filter((r) => r.matchSource !== "manual" && !diskSet.has(r.title))
    .map((r) => r.title)
  if (orphanTitles.length > 0) {
    for (const title of orphanTitles) {
      db.delete(posterMatches)
        .where(and(eq(posterMatches.folderId, folderId), eq(posterMatches.title, title)))
        .run()
    }
    logger.info({ msg: "sync_orphans_pruned", folderId, count: orphanTitles.length })
  }
  ```

  Insert this block after:
  ```ts
  const manualSet = new Set(existingRows.filter((r) => r.matchSource === "manual").map((r) => r.title))
  ```
  and before:
  ```ts
  const targets = force
  ```

- [ ] **Step 5: Run tests to verify they pass**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/sync.test.ts 2>&1 | tail -20
  ```

  Expected: all orphan pruning tests pass.

- [ ] **Step 6: Commit**

  ```bash
  cd /mnt/user/projects/git/posterama && git add lib/sync.ts lib/__tests__/sync.test.ts && git commit -m "feat: prune orphaned rows in syncFolder before processing"
  ```

---

## Task 4: `syncAllFolders` destructive mode

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/sync.ts`
- Modify: `lib/__tests__/sync.test.ts`

- [ ] **Step 1: Write failing tests**

  Add to `lib/__tests__/sync.test.ts` a new describe block for `syncAllFolders`. The mock for `db.select` for the folders list and `readdirSync` for the pre-pass must both be set up; since we just want to test the destructive delete behaviour, mock the folder list as empty so the loop body is never entered.

  ```ts
  describe("syncAllFolders — destructive mode", () => {
    beforeEach(() => {
      // Folder list returns empty so the pre-pass and main loop don't run
      mockSelect([]) // db.select for folders list
      vi.mocked(readdirSync).mockReturnValue([] as any)
    })

    it("deletes all non-manual rows upfront when force=true", async () => {
      const del = mockDelete()
      await syncAllFolders(true)
      expect(del.where).toHaveBeenCalled()
      expect(vi.mocked(logger.info)).toHaveBeenCalledWith(
        expect.objectContaining({ msg: "library_resync_destructive" })
      )
    })

    it("does NOT delete any rows when force=false", async () => {
      const del = mockDelete()
      await syncAllFolders(false)
      expect(del.where).not.toHaveBeenCalled()
    })
  })
  ```

- [ ] **Step 2: Run tests to verify they fail**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/sync.test.ts 2>&1 | tail -20
  ```

  Expected: both new tests fail.

- [ ] **Step 3: Add destructive delete to `syncAllFolders`**

  In `lib/sync.ts`, in `syncAllFolders`, immediately before `let grandTotal = 0`:

  ```ts
  if (force) {
    const deleted = db.delete(posterMatches)
      .where(ne(posterMatches.matchSource, "manual"))
      .run()
    logger.info({ msg: "library_resync_destructive", rowsDeleted: deleted.changes })
  }
  ```

  > `ne` is now available from the updated drizzle import added in Task 3. The `.run()` return value exposes `.changes: number` directly — see `lib/cache.ts:cacheFlush` for the established pattern.

- [ ] **Step 4: Run full test suite**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/ 2>&1 | tail -30
  ```

  Expected: all tests in `lib/__tests__/` pass.

- [ ] **Step 5: Run typecheck**

  ```bash
  cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | tail -20
  ```

  Expected: no errors.

- [ ] **Step 6: Commit**

  ```bash
  cd /mnt/user/projects/git/posterama && git add lib/sync.ts lib/__tests__/sync.test.ts && git commit -m "feat: destructive delete in syncAllFolders when force=true"
  ```

---

## Task 5: Final verification

**Skills:** none

- [ ] **Step 1: Run full test suite**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run 2>&1 | tail -30
  ```

  Expected: all tests pass.

- [ ] **Step 2: Run typecheck**

  ```bash
  cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | tail -10
  ```

  Expected: no errors.

- [ ] **Step 3: Run lint**

  ```bash
  cd /mnt/user/projects/git/posterama && npm run lint 2>&1 | tail -10
  ```

  Expected: no errors.

- [ ] **Step 4: Final commit tag**

  If all checks pass and no fixup commits are needed, done. Otherwise address issues and commit fixups before calling complete.
