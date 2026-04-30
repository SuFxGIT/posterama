# Normalize Collection-Type Folders — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow `normalizeFolders` to run the collection pass for `folder.type === "collection"` folders, which are currently skipped entirely.

**Architecture:** Remove the early `continue` guard for collection folders. Hoist three declarations (`baseUrl`, `folderChanged`, `refreshTitles`) above a new `if (folder.type !== "collection")` guard that wraps the movie/TV-only passes. The collection pass and tail already work correctly — no logic changes needed there.

**Tech Stack:** TypeScript, drizzle-orm, better-sqlite3, Vitest

**Skills:** `executing-plans`

---

## File Map

| File | Change |
|------|--------|
| `lib/normalize.ts` | Restructure loop body — remove skip guard, hoist 3 vars, wrap movie/TV passes |
| `lib/__tests__/normalize.test.ts` | Remove stale `posterMatches` mocks from 2 no-Plex tests; add 1 new collection-type test |

---

### Task 1: Write the failing test

Add the new collection-type folder test so it is red before the implementation.

**Files:**
- Modify: `lib/__tests__/normalize.test.ts`

- [ ] **Step 1: Add the collection-type folder test at end of file**

Append immediately after the closing `})` on the last line of `lib/__tests__/normalize.test.ts` (currently line 1061):

```ts
describe("normalizeFolders — collection-type folder", () => {
  const COLLECTION_FOLDER = { id: "cf1", path: "/media/collections", type: "collection", plexLibraryKeys: '["1"]' }

  it("skips fetchPlexTmdbMap and runs only the collection pass", async () => {
    mockSelect([COLLECTION_FOLDER])           // db.select call #1: assetFolders
    // No posterMatches mockSelect — query is inside if (folder.type !== "collection") and never runs
    mockSelect([{ id: "c1", folderId: "cf1", title: "MCU Films", plexRatingKey: "rk1" }])  // db.select call #2: plexCollections

    vi.mocked(fetchPlexCollections).mockResolvedValue([
      { title: "Marvel Cinematic Universe", ratingKey: "rk1", summary: null, thumbUrl: "" },
    ])

    vi.mocked(fs.existsSync).mockImplementation((p: any) => {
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
})
```

- [ ] **Step 2: Run the tests — confirm the new test fails**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts
```

Expected: all existing tests pass; the new collection-type test **fails** with something like `Expected: "Marvel Cinematic Universe" / Received: never called` because the current `collection` skip guard prevents the collection pass from running.

---

### Task 2: Restructure `normalizeFolders` in `lib/normalize.ts`

**Files:**
- Modify: `lib/normalize.ts`
- Modify: `lib/__tests__/normalize.test.ts`

- [ ] **Step 1: Read the current loop body to get exact line numbers**

Read lines 256–315 of `lib/normalize.ts` to confirm current positions of:
- The 3-line collection skip guard (`if (folder.type === "collection")`)
- `const rows = db.select()...posterMatches`
- `const settings = getSettings()`
- `const libraryKeys = parsePlexKeys(...)`
- The no-Plex `continue` guard
- `const folderType = folder.type`
- `const baseUrl = settings.plexUrl.replace(...)`
- `let folderChanged = false`
- `const refreshTitles = new Set<string>()`

- [ ] **Step 2: Delete the 3-line collection skip guard**

Remove exactly these lines:

```ts
    if (folder.type === "collection") {
      onProgress?.(++current, total)
      continue
    }
```

- [ ] **Step 3: Restructure the loop body**

The current order after `signal?.throwIfAborted()` is:

```ts
    const rows = db
      .select()
      .from(posterMatches)
      .where(eq(posterMatches.folderId, folder.id))
      .all()

    const settings = getSettings()
    const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
    if (!settings?.plexUrl || !settings.plexToken || libraryKeys.length === 0) {
      logger.info({ msg: "normalize_skipped_no_plex", detail: `No Plex credentials or library keys configured`, folderId: folder.id })
      onProgress?.(++current, total)
      continue
    }

    const folderType = folder.type
    const baseUrl = settings.plexUrl.replace(/\/+$/, "")

    // ... fetchPlexTmdbMap try/catch ...
    // ... tmdbToDir / groups setup ...

    let folderChanged = false
    const refreshTitles = new Set<string>()

    // MERGE PASS ...
    // RENAME PASS ...
    // COLLECTION PASS ...
```

Replace the section from `const rows` through `const refreshTitles` (do not touch the passes themselves) with:

```ts
    const settings = getSettings()
    const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
    if (!settings?.plexUrl || !settings.plexToken || libraryKeys.length === 0) {
      logger.info({ msg: "normalize_skipped_no_plex", detail: `No Plex credentials or library keys configured`, folderId: folder.id })
      onProgress?.(++current, total)
      continue
    }

    const baseUrl = settings.plexUrl.replace(/\/+$/, "")
    let folderChanged = false
    const refreshTitles = new Set<string>()

    if (folder.type !== "collection") {
      const rows = db
        .select()
        .from(posterMatches)
        .where(eq(posterMatches.folderId, folder.id))
        .all()

      const folderType = folder.type

      // fetchPlexTmdbMap try/catch (unchanged)
      // tmdbToDir / groups setup (unchanged)
      // MERGE PASS (unchanged)
      // RENAME PASS (unchanged)
    }

    // COLLECTION PASS (unchanged — starts here)
```

In other words: move `settings`/`libraryKeys`/Plex-guard above `rows`; hoist `baseUrl`, `folderChanged`, `refreshTitles` above a new `if (folder.type !== "collection")` block; move `rows`, `folderType`, the `fetchPlexTmdbMap` try/catch, `tmdbToDir`/`groups` setup, the merge pass, and the rename pass — all of it — inside that `if` block. Everything from the collection pass onwards is untouched.

- [ ] **Step 4: Remove the stale `posterMatches` mocks from the two no-Plex tests**

In `lib/__tests__/normalize.test.ts`, find the `"normalizeFolders — no Plex config"` describe block. After the restructure, `getSettings()`/`parsePlexKeys`/Plex-config-check run before the `posterMatches` query, so a movie folder with no Plex config hits `continue` before that query ever runs. Remove the stale `mockSelect([])` from both tests:

```ts
// "skips folder when plexUrl is missing" — remove this line:
mockSelect([])                // db.select call #2: posterMatches

// "skips folder when libraryKeys is empty" — remove this line:
mockSelect([])                // db.select call #2: posterMatches
```

- [ ] **Step 5: Run the tests — all should pass**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts
```

Expected: all tests pass, including the new collection-type folder test.

- [ ] **Step 6: Run full test suite**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run
```

Expected: all tests pass.

- [ ] **Step 7: Typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck
```

Expected: no errors.

- [ ] **Step 8: Commit**

```bash
cd /mnt/user/projects/git/posterama && git add lib/normalize.ts lib/__tests__/normalize.test.ts && git commit -m "feat: normalize collection-type folders via collection pass"
```
