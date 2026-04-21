# Normalize Improvements — Design Spec

**Date:** 2026-04-22
**Status:** Approved

---

## Overview

Two improvements to `normalizeFolders` in `lib/normalize.ts`:

1. **`posterMatches` guard bypass** — manual matches bypass `_isSafeToNormalize` because user-asserted identity is more trustworthy than the similarity heuristic.
2. **Collection normalize pass** — a new third pass normalizes `plexCollections` rows using `plexRatingKey` as the identity anchor, with the same merge/rename/trash mechanics as the existing movie/TV passes.

---

## Part 1 — `posterMatches` Guard Bypass

### Rename pass (single-row group, dir name ≠ Plex canonical)

- If `row.matchSource === "manual"` → skip `_isSafeToNormalize`, rename unconditionally to Plex canonical name.
- After rename, DB row is written with `matchSource: "plex"` (as today — the manual origin is no longer meaningful once the name matches Plex).
- All other rename-pass behaviour (orphan pruning skip for manual, canonical-dir-exists block, disk error handling) is unchanged.

### Merge pass (multi-row group, same `tmdbId`)

- Compute `allManual = group.every(r => r.matchSource === "manual")` before the stale-dir loop.
- If `allManual === true` → skip `_isSafeToNormalize` for every stale dir; proceed unconditionally to merge.
- If mixed group (some `"manual"`, some not) → each stale dir still runs `_isSafeToNormalize` as today.
- Conflict detection (same-stem file exists in both dirs) still runs regardless of `matchSource` — conflicting files go to trash as normal.
- Manual orphan pruning skip (dir missing on disk → stale row not pruned) is unchanged.

---

## Part 2 — Collection Normalize Pass

### When it runs

Third pass inside `normalizeFolders`, per folder, after the existing movie/TV rename pass. Only runs if Plex is configured for the folder (same credential check as the existing passes).

### Canonical name source

Call `fetchPlexCollections(baseUrl, token, libraryKeys[i])` for each library key associated with the folder. Build `ratingKey → sanitizeDirName(title)` as the canonical name map. If `fetchPlexCollections` throws → log `normalize_collection_plex_map_failed`, skip the collection pass for that folder entirely.

### Grouping

Query all `plexCollections` rows for the folder. Group by `plexRatingKey`. Rows with `plexRatingKey IS NULL` are skipped — no Plex anchor means nothing to normalize against. Groups whose `plexRatingKey` does not appear in the Plex map (collection deleted from Plex) are skipped and logged as `normalize_collection_skipped_not_in_plex`.

### Rename case (group size = 1, `row.title ≠ canonicalTitle`)

`plexRatingKey` is present → identity is confirmed by Plex, proceed unconditionally (no similarity guard).

- If canonical dir **does not** exist on disk → `renameSync(currentPath, canonicalPath)`, update `plexCollections.title` to `canonicalTitle`. Log `normalize_collection_renamed`.
- If canonical dir **already exists** on disk → move files from current dir into canonical dir using the same file-move + conflict-to-trash logic as the merge case, then delete the current dir and update the DB row `title` to `canonicalTitle`. Log `normalize_collection_merged`.

### Merge case (group size ≥ 2, same `plexRatingKey`; also triggered by rename-into-existing)

Canonical row = the row whose `title === canonicalTitle`. If no such row exists in the DB, insert one; if canonical dir doesn't exist on disk, create it with `mkdirSync`.

For each stale row (`title ≠ canonicalTitle`):

1. If stale dir does not exist on disk → delete stale `plexCollections` row (cascade deletes `collectionMembers`). Log `normalize_collection_orphan_pruned`.
2. Partition stale dir files into image stems and other files (same `_partitionDirFiles` helper).
3. For each file in stale dir:
   - If same stem exists in canonical dir → copy stale file to trash (`TRASH_DIR/{folderId}/{staleTitle}-{runId}/`), delete from stale dir. Set `hadConflict = true`.
   - Otherwise → move file into canonical dir.
4. If `hadConflict` → log `normalize_collection_conflict`, increment `conflicts`.
5. If stale dir is now empty → `rmdirSync`, delete stale `plexCollections` row (cascade deletes its `collectionMembers`). Increment `collectionMerged`. Log `normalize_collection_merged`.

### Orphan pruning (no merge context)

For any `plexCollections` row with a `plexRatingKey` whose dir does not exist on disk (group size = 1, no rename needed, dir missing) → delete the DB row. Log `normalize_collection_orphan_pruned`.

### Disk errors

Per-item `try/catch` → log `normalize_collection_disk_error`, increment `skipped`.

---

## Result Counters

Extend `NormalizeResult` with:

```ts
collectionRenamed: number   // single collection dirs renamed to Plex canonical
collectionMerged: number    // stale collection dirs merged into canonical
```

Existing `skipped` and `conflicts` counters absorb collection-pass skips and conflicts respectively.

---

## Logging

Follow the existing pattern in `normalizeFolders`: every log line carries `msg`, a human-readable `detail` string, `folderId`, and the relevant identifiers. Use `logger.warn` for skips caused by data problems; `logger.info` for successful operations and expected skips; `logger.error` for unexpected failures.

### New log lines

| `msg` | Level | `detail` | Extra fields |
|-------|-------|----------|--------------|
| `normalize_collection_plex_map_failed` | `error` | `"Failed to fetch Plex collections — skipping collection pass for folder"` | `folderId`, `err` |
| `normalize_collection_skipped_not_in_plex` | `warn` | `"plexRatingKey not found in Plex — collection may have been deleted"` | `folderId`, `plexRatingKey`, `dirs` (array of titles in group) |
| `normalize_collection_renamed` | `info` | `"Collection renamed to match Plex canonical name"` | `folderId`, `from`, `to` |
| `normalize_collection_merged` | `info` | `"Stale collection merged into canonical"` | `folderId`, `canonical`, `stale` |
| `normalize_collection_conflict` | `warn` | `"Conflicting files quarantined to trash during collection merge"` | `folderId`, `canonical`, `stale`, `trash` |
| `normalize_collection_orphan_pruned` | `info` | `"Collection directory no longer on disk — DB entry removed"` | `folderId`, `plexRatingKey`, `dir` |
| `normalize_collection_disk_error` | `error` | `"Disk error during collection normalize"` | `folderId`, `dir`, `err` |

### Summary log line

Extend the existing `normalize_completed` log line to include the new counters:

```
normalize_completed  { ..., collectionRenamed, collectionMerged }
```

---

## Testing

### `posterMatches` guard bypass tests (new, in `lib/__tests__/normalize.test.ts`)

- Manual single-row rename → bypasses `_isSafeToNormalize`, renames successfully
- All-manual merge group → bypasses `_isSafeToNormalize` for all stale dirs, merges
- Mixed group (one manual, one plex) → stale dir still runs `_isSafeToNormalize` as before

### Collection pass tests (new, in `lib/__tests__/normalize.test.ts`)

- Clean rename: single row, title ≠ canonical, canonical dir absent → `renameSync`, DB updated
- Rename-into-existing: single row, canonical dir already exists → files moved, stale row deleted
- Multi-row merge: two rows, same `plexRatingKey` → files merged, stale row deleted, members re-fetched
- Conflict-to-trash: conflicting file stem → stale file moved to trash, merge still completes
- Orphan pruning: row with `plexRatingKey`, dir missing → row deleted
- No-`plexRatingKey` rows → skipped entirely
- `fetchPlexCollections` failure → collection pass skipped for that folder, movie/TV passes unaffected

### Existing tests

All 41 existing normalize tests must continue to pass. No changes to `_isSafeToNormalize`, `_normalizeTitle`, `_jaroWinkler`, or `_partitionDirFiles` signatures.

---

## Files Changed

| File | Change |
|------|--------|
| `lib/normalize.ts` | Add `allManual` guard bypass in merge pass; add manual bypass in rename pass; add collection normalize pass; extend `NormalizeResult` type |
| `lib/__tests__/normalize.test.ts` | New unit tests for guard bypass and collection pass |
