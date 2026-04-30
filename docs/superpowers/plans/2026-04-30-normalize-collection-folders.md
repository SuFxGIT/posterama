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

### Task 1: Fix the two broken no-Plex tests

After the `normalize.ts` change in Task 2, `getSettings()`/`parsePlexKeys`/Plex-config-check will run before the `posterMatches` query. The two "no Plex config" tests each have a stale `mockSelect([])` for `posterMatches` that will break.

Write the test fixes first so they are red before the implementation and green after — proper TDD order.

**Files:**
- Modify: `lib/__tests__/normalize.test.ts`

- [ ] **Step 1: Remove the stale `posterMatches` mock from both no-Plex tests**

In `lib/__tests__/normalize.test.ts`, find the `"normalizeFolders — no Plex config"` describe block (around line 266). Remove the `mockSelect([])` line from both tests:

```ts
// "skips folder when plexUrl is missing"
// before:
mockSelect([FOLDER])          // db.select call #1: assetFolders
mockSelect([])                // db.select call #2: posterMatches  ← DELETE

// after:
mockSelect([FOLDER])          // db.select call #1: assetFolders

// "skips folder when libraryKeys is empty"
// before:
mockSelect([FOLDER])          // db.select call #1: assetFolders
mockSelect([])                // db.select call #2: posterMatches  ← DELETE

// after:
mockSelect([FOLDER])          // db.select call #1: assetFolders
```

- [ ] **Step 2: Add the new collection-type folder test**

Immediately after the closing `})` of the `"normalizeFolders — collection pass"` describe block (around line 990), add:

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

- [ ] **Step 3: Run the tests — confirm they fail**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts
```

Expected: the 2 no-Plex tests pass (they're already correct before the impl change since `posterMatches` mock removal doesn't affect current code path), but the new collection-type test **fails** because the `collection` skip guard still exists.

---

### Task 2: Restructure `normalizeFolders` in `lib/normalize.ts`

**Files:**
- Modify: `lib/normalize.ts`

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

Remove exactly these lines (the early continue for collection folders):

```ts
    if (folder.type === "collection") {
      onProgress?.(++current, total)
      continue
    }
```

- [ ] **Step 3: Move `const rows` and hoist `baseUrl`, `folderChanged`, `refreshTitles`**

The current order after the `signal?.throwIfAborted()` line is:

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

Replace it with:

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

      // ... fetchPlexTmdbMap try/catch (unchanged) ...
      // ... tmdbToDir / groups setup (unchanged) ...
      // MERGE PASS (unchanged) ...
      // RENAME PASS (unchanged) ...
    }

    // COLLECTION PASS (unchanged — starts here) ...
```

In other words: move `settings`/`libraryKeys`/Plex-guard above `rows`; hoist `baseUrl`, `folderChanged`, `refreshTitles` above the new `if` block; move `rows` + `folderType` + everything through the end of the rename pass inside `if (folder.type !== "collection") { ... }`. Do NOT touch any code inside the collection pass block.

- [ ] **Step 4: Run the tests — all should pass**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts
```

Expected: all tests pass, including the new collection-type folder test.

- [ ] **Step 5: Run full test suite**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run
```

Expected: all tests pass.

- [ ] **Step 6: Typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck
```

Expected: no errors.

- [ ] **Step 7: Commit**

```bash
cd /mnt/user/projects/git/posterama && git add lib/normalize.ts lib/__tests__/normalize.test.ts && git commit -m "feat: normalize collection-type folders via collection pass"
```
