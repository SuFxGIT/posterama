# Normalize Collection-Type Folders — Design Spec

## Goal

`normalizeFolders` currently skips `folder.type === "collection"` entirely. Collection-type folders should participate in the collection pass: rename and merge collection dirs to match Plex canonical names, then trigger `refreshCardData` and `refreshFolderStats` on any changes.

---

## Background

`normalizeFolders` iterates all asset folders and runs up to three passes per folder:

| Pass | Table | Purpose |
|------|-------|---------|
| Merge | `posterMatches` | Collapse multiple dirs with same `tmdbId` into canonical |
| Rename | `posterMatches` | Rename single-entry dir to match Plex canonical name |
| Collection | `plexCollections` | Rename/merge collection dirs using `plexRatingKey` as anchor |

The merge and rename passes are movie/TV-only (they operate on `posterMatches` rows). The collection pass is already fully implemented and works correctly for movie/TV folders — but it only runs after the merge/rename passes, which are gated behind an early `continue` for `folder.type === "collection"`.

Collection-type folders have `plexCollections` rows written by `plexCollectionSync` with `folderId` set to their own ID. The collection pass queries `plexCollections WHERE folderId = folder.id`, so it will correctly find rows for collection-type folders without any query changes.

---

## Design

### Approach

Remove the early `continue` guard for collection-type folders and wrap only the movie/TV-specific code (merge + rename passes) in a `if (folder.type !== "collection")` block. Everything else — settings/keys validation, the collection pass, `refreshFolderStats`, the `refreshCardData` loop, `onProgress` — runs for all folder types.

### Structural change to `lib/normalize.ts`

The current loop body order is:

```
1.  signal?.throwIfAborted()
2.  if (folder.type === "collection") { continue }   ← DELETE THIS BLOCK
3.  const rows = db.select().from(posterMatches)...  ← move inside guard below
4.  const settings = getSettings()
5.  const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
6.  if (!settings?.plexUrl || ...) { continue }
7.  const folderType = folder.type                   ← move inside guard below
8.  const baseUrl = settings.plexUrl.replace(...)    ← hoist to before guard
9.  fetchPlexTmdbMap(...)                            ← move inside guard below
10. tmdbToDir, groups setup                          ← move inside guard below
11. let folderChanged = false                        ← hoist to before guard
12. const refreshTitles = new Set<string>()          ← hoist to before guard
13. MERGE PASS                                       ← move inside guard below
14. RENAME PASS                                      ← move inside guard below
15. COLLECTION PASS                                  ← stays outside guard
16. if (folderChanged) refreshFolderStats(...)       ← stays outside guard
17. for (title of refreshTitles) refreshCardData()   ← stays outside guard
18. onProgress?.(++current, total)                   ← stays outside guard
```

After the edit the loop body becomes:

```
1.  signal?.throwIfAborted()
2.  const settings = getSettings()
3.  const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
4.  if (!settings?.plexUrl || !settings.plexToken || libraryKeys.length === 0) { continue }
5.  const baseUrl = settings.plexUrl.replace(/\/+$/, "")
6.  let folderChanged = false
7.  const refreshTitles = new Set<string>()
8.  if (folder.type !== "collection") {
9.    const rows = db.select().from(posterMatches)...
10.   const folderType = folder.type
11.   // fetchPlexTmdbMap — its catch block still does skipped++; onProgress; continue (outer loop)
12.   // tmdbToDir, groups setup
13.   // MERGE PASS
14.   // RENAME PASS
15. }
16. COLLECTION PASS (unchanged)
17. if (folderChanged) refreshFolderStats(...)
18. for (title of refreshTitles) refreshCardData()
19. onProgress?.(++current, total)
```

**Key constraints for the implementer:**
- Only restructure what is listed above. The collection pass block (~lines 495–725) is not modified at all.
- The `continue` inside the `fetchPlexTmdbMap` catch block is inside `if (folder.type !== "collection")` but still exits the outer `for` loop correctly — `continue` applies to the nearest enclosing loop, not the `if`.

### No other files change

The collection pass code itself (lines ~495–725) is unchanged. It already:
- Fetches `fetchPlexCollections` using `libraryKeys`
- Queries `plexCollections WHERE folderId = folder.id`
- Performs disk rename/merge using `folder.path`
- Writes to `refreshTitles` and `folderChanged`

All of these work identically for collection-type folders.

---

## Testing

**File:** `lib/__tests__/normalize.test.ts`

Add one new `describe` block immediately after the existing `"normalizeFolders — collection pass"` block.

```ts
describe("normalizeFolders — collection-type folder", () => {
  const COLLECTION_FOLDER = { id: "cf1", path: "/media/collections", type: "collection", plexLibraryKeys: '["1"]' }

  it("skips fetchPlexTmdbMap and runs only the collection pass", async () => {
    mockSelect([COLLECTION_FOLDER])
    // No posterMatches mockSelect — the query is never reached for collection folders
    mockSelect([{ id: "c1", folderId: "cf1", title: "MCU Films", plexRatingKey: "rk1" }])  // plexCollections

    vi.mocked(fetchPlexCollections).mockResolvedValue([
      { title: "Marvel Cinematic Universe", ratingKey: "rk1", summary: null, thumbUrl: "" }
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

The test verifies the three key behaviours in one shot:
1. `fetchPlexTmdbMap` is never called (movie/TV block skipped).
2. The collection pass runs and renames the stale dir to canonical.
3. `refreshFolderStats` and `refreshCardData` are triggered after the change.

**`mockSelect` call count must be exact** — `db.select` is mocked with `mockReturnValueOnce` so call order matters.

**Required updates to existing tests** — after the fix, `getSettings()`/`parsePlexKeys`/Plex-config-check move before the `posterMatches` query. For movie folders with no Plex config, `continue` now fires before `posterMatches` is queried. The two tests in `"normalizeFolders — no Plex config"` each have a stale `mockSelect([])` for `posterMatches` — remove those calls:

```ts
// before (both no-Plex tests)
mockSelect([FOLDER])  // assetFolders
mockSelect([])        // posterMatches  ← DELETE this line

// after
mockSelect([FOLDER])  // assetFolders only
```

For the new collection-type folder test: no `posterMatches` mock is needed (query never runs). `plexCollections` is the 2nd `mockSelect` call.

---

## Out of Scope

- No new scheduler tasks, mutex groups, or UI changes.
- No changes to `plex-collection-sync.ts` or any other file.
- No changes to the `NormalizeResult` type — `collectionRenamed` and `collectionMerged` counters already exist.
