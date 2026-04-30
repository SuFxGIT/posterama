# Collection Merge `refreshCardData` Fix — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a collection merge, call `refreshCardData` so the poster card updates in the grid.

**Architecture:** Add `refreshTitles.add(canonicalTitle)` at both `collectionMerged++` sites in `lib/normalize.ts`. Two new tests verify the behaviour.

**Tech Stack:** TypeScript, Vitest, better-sqlite3/drizzle mocks.

---

### Task 1: Write two failing tests

**Skills:** none

**Files:**
- Modify: `lib/__tests__/normalize.test.ts`

- [ ] **Step 1: Append two test cases inside the existing `"normalizeFolders — collection-type folder"` describe block** (after the existing `"skips fetchPlexTmdbMap..."` test, before the closing `}`)

```ts
  it("single-entry merge: calls refreshCardData with canonical title", async () => {
    mockSelect([COLLECTION_FOLDER])           // db.select call #1: assetFolders
    mockSelect([{ id: "c1", folderId: "cf1", title: "Old MCU", plexRatingKey: "rk1" }])  // db.select call #2: plexCollections

    vi.mocked(fetchPlexCollections).mockResolvedValue([
      { title: "Marvel Cinematic Universe", ratingKey: "rk1", summary: null, thumbUrl: "" },
    ])

    // Both currentPath and canonicalPath exist → merge branch
    vi.mocked(fs.existsSync).mockImplementation((p: any) => {
      const s = String(p)
      return s === "/media/collections/Old MCU" || s === "/media/collections/Marvel Cinematic Universe"
    })
    vi.mocked(fs.readdirSync).mockReturnValue([] as any)  // empty after move → rmSync branch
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
    vi.mocked(fs.existsSync).mockImplementation((p: any) => {
      const s = String(p)
      return s === "/media/collections/MCU" || s === "/media/collections/MCU Films"
    })
    vi.mocked(fs.readdirSync).mockReturnValue([] as any)  // empty after move → rmSync branch
    mockInsert()    // insert canonical row (db.insert call inside multi-entry group)
    mockDelete()    // delete stale rows (two iterations, mockReturnValue covers both)

    const result = await normalizeFolders()

    expect(result.collectionMerged).toBe(2)
    expect(refreshCardData).toHaveBeenCalledTimes(1)
    expect(refreshCardData).toHaveBeenCalledWith("cf1", "Marvel Cinematic Universe")
  })
```

- [ ] **Step 2: Run the new tests to confirm they fail**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -20
```

Expected: 2 tests fail with `AssertionError: expected "refreshCardData" to be called with arguments: [ 'cf1', 'Marvel Cinematic Universe' ]` (refreshCardData is never called — that is the bug being fixed). `result.collectionMerged` assertions pass. All 256 existing tests still pass.

---

### Task 2: Add `refreshTitles.add` at both merge sites, run tests, commit

**Skills:** none

**Files:**
- Modify: `lib/normalize.ts`

- [ ] **Step 1: Add `refreshTitles.add(canonicalTitle)` to the single-entry merge path**

Find the single-entry merge block. It looks like:

```ts
                collectionMerged++
                folderChanged = true
                logger.info({
                  msg: "normalize_collection_merged",
                  detail: "Stale collection merged into canonical",
                  folderId: folder.id,
                  canonical: canonicalTitle,
                  stale: row.title,
                })
```

Replace with:

```ts
                collectionMerged++
                folderChanged = true
                refreshTitles.add(canonicalTitle)
                logger.info({
                  msg: "normalize_collection_merged",
                  detail: "Stale collection merged into canonical",
                  folderId: folder.id,
                  canonical: canonicalTitle,
                  stale: row.title,
                })
```

- [ ] **Step 2: Add `refreshTitles.add(canonicalTitle)` to the multi-entry merge path**

Find the multi-entry merge block. It looks like:

```ts
              collectionMerged++
              folderChanged = true
              logger.info({
                msg: "normalize_collection_merged",
                detail: "Stale collection merged into canonical",
                folderId: folder.id,
                canonical: canonicalTitle,
                stale: staleRow.title,
              })
```

Replace with:

```ts
              collectionMerged++
              folderChanged = true
              refreshTitles.add(canonicalTitle)
              logger.info({
                msg: "normalize_collection_merged",
                detail: "Stale collection merged into canonical",
                folderId: folder.id,
                canonical: canonicalTitle,
                stale: staleRow.title,
              })
```

- [ ] **Step 3: Verify the two blocks are distinct** — one has `stale: row.title`, the other has `stale: staleRow.title`. Confirm both edits are in place.

- [ ] **Step 4: Run normalize tests**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize.test.ts 2>&1 | tail -10
```

Expected: all tests pass.

- [ ] **Step 5: Run full test suite**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run 2>&1 | tail -5
```

Expected: all tests pass (258 total).

- [ ] **Step 6: Typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | tail -5
```

Expected: no errors.

- [ ] **Step 7: Commit**

```bash
cd /mnt/user/projects/git/posterama && git add lib/normalize.ts lib/__tests__/normalize.test.ts && git commit -m "fix: call refreshCardData after collection merge"
```
