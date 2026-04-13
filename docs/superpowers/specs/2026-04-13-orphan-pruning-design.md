# Orphan Row Pruning + Destructive Full Resync — Design Spec

**Date:** 2026-04-13  
**Status:** Approved

---

## Problem

`posterMatches` rows can become orphaned — the DB row exists but the disk directory it references has been deleted. Before commit `7d63a81` (April 13, 2026), the poster-delete route did not remove the corresponding `posterMatches` row, leaving ~1 month of potential orphans.

Two failure modes arise from orphaned rows:

1. **`normalize_disk_error` ENOENT** — the normalize MERGE pass tries to `rmdirSync` a stale dir that doesn't exist on disk, causing a logged error.
2. **Invisible bloat** — sync skips orphaned rows silently because their title is in `matchedSet`; they never re-match.

Additionally, `library-resync` (`syncAllFolders(force=true)`) is not truly destructive: it re-matches non-manual dirs but does not delete any rows. An orphaned row with `matchSource !== "manual"` survives indefinitely unless normalize or manual action removes it.

---

## Goals

1. **Normalize resilience** — normalize MERGE and RENAME passes handle missing-on-disk dirs gracefully: delete the DB row, log the event, count it as `pruned` (not an error).
2. **Sync pruning** — every `syncFolder` run removes orphaned rows (in DB, not on disk) for the folder before processing.
3. **Destructive full resync** — when `force=true`, `syncAllFolders` deletes ALL non-manual `posterMatches` rows across all folders before the loop starts, so a quick sync can resume safely after an interrupted resync.

---

## Non-Goals

- Manual match rows (`matchSource = "manual"`) are never auto-deleted.
- No changes to the UI or task-result surfaces beyond what flows naturally from the updated types.
- No changes to `FolderSyncResult` or `GlobalSyncResult` types.

---

## Design

### 1. `lib/normalize.ts` — Orphan Pruning

#### `NormalizeResult` type change

Add `pruned: number` field:

```ts
export type NormalizeResult = {
  renamed: number     // single dirs renamed to match Plex canonical name
  merged: number      // stale dirs successfully merged into canonical
  skipped: number     // dirs/groups skipped due to errors
  conflicts: number   // stale dirs skipped because both dirs have a poster
  pruned: number      // orphaned DB rows deleted (dir no longer on disk)
}
```

#### MERGE pass

Before the `_isSafeToNormalize` call for each `staleDir`, add an existence check:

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

This prevents ENOENT from `rmdirSync` further down. The row is cleaned up, not counted as an error.

#### RENAME pass

Before `renameSync(currentPath, canonicalPath)`:

```ts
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
```

**Return value:** `return { renamed, merged, skipped, conflicts, pruned }`

---

### 2. `lib/sync.ts` — `syncFolder` Orphan Pruning

After `existingRows` and `allTitles` are computed, identify and delete orphaned non-manual rows.

**Import addition:** Add `and` to the `drizzle-orm` import in `sync.ts` (currently only `eq` is imported).

```ts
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

This runs on every `syncFolder` invocation (both quick and full resync), catching any orphans introduced since the last sync.

**No changes to `FolderSyncResult`.**

---

### 3. `lib/sync.ts` — `syncAllFolders` Destructive Mode

When `force=true`, before the pre-pass count, delete ALL non-manual `posterMatches` rows across all folders in one query.

**Import addition:** Add `ne` to the `drizzle-orm` import in `sync.ts`.

```ts
if (force) {
  const deleted = db.delete(posterMatches)
    .where(ne(posterMatches.matchSource, "manual"))
    .run()
  logger.info({ msg: "library_resync_destructive", rowsDeleted: deleted.changes })
}
```

> **Note:** `matchSource` is nullable in the schema. SQL `ne` skips NULL rows (NULL ≠ 'manual' returns NULL in SQLite, not TRUE). In practice every insert sets `matchSource`, so this is not a real risk — but if paranoid, use `or(isNull(...), ne(...))` instead.

**Effect:** The pre-pass then counts all non-manual disk dirs as unmatched (correct). If the resync is interrupted, a subsequent quick sync (`force=false`) sees all the unmatched dirs and re-processes them without risk of missing orphans.

**Placement:** Immediately before `let grandTotal = 0`.

---

## Data Flow

```
syncAllFolders(force=true)
  │
  ├─ [NEW] DELETE all non-manual posterMatches rows
  │
  ├─ Pre-pass: count disk dirs per folder
  │
  └─ For each folder:
       syncFolder(id, force=true, ...)
         │
         ├─ [NEW] Prune orphaned rows (non-manual, not on disk)
         │
         └─ Process unmatched/non-manual dirs → TMDB match → upsert

normalizeFolders()
  └─ For each folder, for each tmdbId group:
       MERGE pass:
         ├─ [NEW] staleDir missing → prune DB row, pruned++
         └─ staleDir exists → continue existing logic
       RENAME pass:
         ├─ [NEW] currentPath missing → prune DB row, pruned++
         └─ currentPath exists → continue existing logic
```

---

## Error Handling

- Orphan pruning in `syncFolder` is a pure DB operation; no new error paths.
- Orphan pruning in normalize catches what was previously an ENOENT thrown by `rmdirSync`; the `try/catch` around the stale dir block remains intact for any other unexpected disk errors.
- Destructive delete in `syncAllFolders` is a single DB call; if it fails, the function throws and the calling task scheduler records the error normally.

---

## Testing

All tests in `lib/__tests__/` and `hooks/__tests__/`.

### `lib/__tests__/sync.test.ts` (new file or extend existing)

- `syncFolder` prunes a non-manual row whose title is not on disk
- `syncFolder` does NOT prune a manual row whose title is not on disk
- `syncAllFolders(force=true)` deletes all non-manual rows before the pre-pass
- `syncAllFolders(force=false)` does NOT delete any rows upfront

### `lib/__tests__/normalize.test.ts` (extend existing or new)

- MERGE pass: staleDir missing → DB row deleted, `pruned` incremented, no error
- MERGE pass: staleDir exists → existing logic unchanged
- RENAME pass: currentPath missing → DB row deleted, `pruned` incremented, no error
- `NormalizeResult` includes `pruned` field

---

## Files Changed

| File | Change |
|------|--------|
| `lib/normalize.ts` | Add `pruned` to `NormalizeResult`; add orphan checks in MERGE + RENAME passes |
| `lib/sync.ts` | Add orphan pruning in `syncFolder`; add destructive delete in `syncAllFolders` |
| `lib/__tests__/sync.test.ts` | New tests for orphan pruning + destructive mode |
| `lib/__tests__/normalize.test.ts` | New tests for orphan handling + `pruned` counter |
