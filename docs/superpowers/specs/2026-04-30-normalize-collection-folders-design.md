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

**Before:**
```ts
for (const folder of folders) {
  signal?.throwIfAborted()
  if (folder.type === "collection") {      // ← REMOVE
    onProgress?.(++current, total)          //
    continue                                //
  }                                         //

  const rows = db.select()...posterMatches  // movie/TV only
  const settings = getSettings()
  const libraryKeys = parsePlexKeys(...)
  if (!settings?.plexUrl || ...) { continue }

  const folderType = folder.type
  const baseUrl = ...
  // fetchPlexTmdbMap ...
  // tmdbToDir / groups
  let folderChanged = false                 // ← currently declared here
  const refreshTitles = new Set<string>()  // ← currently declared here

  // MERGE PASS
  // RENAME PASS
  // COLLECTION PASS
  if (folderChanged) refreshFolderStats(...)
  for (const title of refreshTitles) { ... }
  onProgress?.(++current, total)
}
```

**After:**
```ts
for (const folder of folders) {
  signal?.throwIfAborted()

  const settings = getSettings()
  const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
  if (!settings?.plexUrl || !settings.plexToken || libraryKeys.length === 0) {
    logger.info({ msg: "normalize_skipped_no_plex", ... })
    onProgress?.(++current, total)
    continue
  }

  const baseUrl = settings.plexUrl.replace(/\/+$/, "")  // ← hoisted here (used by both movie/TV and collection passes)
  let folderChanged = false                              // ← hoisted here
  const refreshTitles = new Set<string>()               // ← hoisted here

  if (folder.type !== "collection") {
    const rows = db.select()...posterMatches
    const folderType = folder.type  // only needed as fetchPlexTmdbMap argument
    // fetchPlexTmdbMap(baseUrl, ...) (with its own continue on failure)
    // tmdbToDir / groups
    // MERGE PASS
    // RENAME PASS
  }

  // COLLECTION PASS — runs for all folder types
  if (folderChanged) refreshFolderStats(...)
  for (const title of refreshTitles) { ... }
  onProgress?.(++current, total)
}
```

**Key details:**
- `baseUrl` (`settings.plexUrl` stripped of trailing slash) is used by **both** the movie/TV block (`fetchPlexTmdbMap`) and the collection pass (`fetchPlexCollections`). It must be declared **outside** the `if (folder.type !== "collection")` block.
- `folderType` is only used as an argument to `fetchPlexTmdbMap`, so it stays inside the `if` block.
- The `posterMatches` rows query is only needed by merge/rename, so it moves inside the `if (folder.type !== "collection")` block.
- The `getSettings()` and `parsePlexKeys` calls stay at the top of the loop body and run for all folder types.
- The inner `continue` inside the `fetchPlexTmdbMap` catch block is inside `if (folder.type !== "collection")`, so it correctly continues the outer `for (const folder of folders)` loop for movie/TV folders only. Collection folders never reach that code path.
- `folderChanged` and `refreshTitles` are hoisted out of the `if` block so the collection pass and the tail can still write to them.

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

One new test block: `folder.type === "collection"` — collection pass runs, movie/TV passes are skipped.

Assertions:
1. `fetchPlexTmdbMap` is **never called**.
2. The collection pass runs — a collection dir with a stale name gets renamed to the Plex canonical title (disk rename + DB update).
3. `refreshFolderStats` is called after the change.
4. `refreshCardData` is called with the canonical title.

---

## Out of Scope

- No new scheduler tasks, mutex groups, or UI changes.
- No changes to `plex-collection-sync.ts` or any other file.
- No changes to the `NormalizeResult` type — `collectionRenamed` and `collectionMerged` counters already exist.
