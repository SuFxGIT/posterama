# Spec: Asset Folders Card Rework + StatsGrid

**Date:** 2026-03-18
**Status:** ✅ Implemented

## Overview

Rework the asset folders page so each folder renders as a Card matching the TaskCard pattern from the schedule page. Extract the stats grid table from `CacheStatsRow` into a shared `StatsGrid` component reused by both the schedule page and the new folder cards. Per-folder stats (Total, Matched, Unmatched, With Poster, Collections) are stored as columns on `asset_folders`, maintained by a shared `refreshFolderStats` helper called at all write sites.

---

## 1. Shared `StatsGrid` component

**New file:** `components/stats-grid.tsx`

Extracted from the inline grid inside `CacheStatsRow` in `app/schedule/page.tsx`.

```ts
type StatsGridProps = {
  items: { label: string; value: string }[]
  className?: string  // caller supplies grid-cols-N class; defaults to auto-fit based on item count
}
```

Renders a bordered, divided grid of label+value cells. Callers pass the appropriate `grid-cols-N` class via `className`. Default fallback: `grid-cols-3`.

`CacheStatsRow` in `schedule/page.tsx` is updated to use `StatsGrid` — no visual change.

---

## 2. DB migration

**New file:** `drizzle/migrations/0011_asset_folder_stats.sql`

```sql
ALTER TABLE asset_folders ADD COLUMN total_count     INTEGER NOT NULL DEFAULT 0;
ALTER TABLE asset_folders ADD COLUMN matched_count   INTEGER NOT NULL DEFAULT 0;
ALTER TABLE asset_folders ADD COLUMN unmatched_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE asset_folders ADD COLUMN with_poster_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE asset_folders ADD COLUMN collection_count INTEGER NOT NULL DEFAULT 0;
```

Journal entry added to `drizzle/migrations/meta/_journal.json` (idx 11).

`lib/schema.ts` updated with the 5 new integer columns (all `.notNull().default(0)`).

---

## 3. `lib/folder-stats.ts` (new)

Exports a single function:

```ts
export function refreshFolderStats(folderId: string): void
```

Implementation:
1. Load folder from DB — return early if not found.
2. `readdirSync(folder.path)` filtered to directories → `total`. Wrapped in try/catch: if the path doesn't exist or is unreadable, `total` and `withPoster` default to 0 and the error is logged; execution continues to DB queries.
3. For each subdir, check `existsSync(join(folder.path, subdir, filename))` for each name in `POSTER_FILENAMES` — count the subdir as "with poster" if at least one match is found. Unreadable subdirs are silently skipped.
4. DB query: `COUNT(*)` from `posterMatches` WHERE `folderId` → `matched`.
5. DB query: `COUNT(*)` from `plexCollections` WHERE `folderId` → `collections`.
6. `unmatched = total - matched`.
7. `db.update(assetFolders).set({ totalCount, matchedCount, unmatchedCount, withPosterCount, collectionCount })`.

Error handling: filesystem errors are caught, logged, and result in 0 counts for FS-derived fields. DB errors propagate to the caller.

---

## 4. Startup backfill (`lib/db.ts`)

After migrations run, iterate all rows in `asset_folders` and call `refreshFolderStats(folder.id)` for each. Each folder is processed independently — no wrapping transaction. This runs synchronously at startup (better-sqlite3 is synchronous; Node is single-threaded) before the server accepts requests, so counts are accurate from the first request. If interrupted mid-loop (e.g. process killed), the next startup resumes from scratch (idempotent). Acceptable cost: one `readdirSync` per folder, typically completing in milliseconds.

---

## 5. Call sites for `refreshFolderStats`

Called after each operation that changes folder contents:

| Location | What changes |
|---|---|
| `lib/sync.ts` — `syncFolder` | matched, unmatched, withPoster |
| `lib/plex-watcher.ts` — recently added handler | total, matched, unmatched |
| `lib/plex-collection-sync.ts` — collection sync | collections |
| `POST /api/asset-folders/[id]/create-from-plex` | total, unmatched |
| `POST /api/asset-folders/[id]/clean-empty` | total, unmatched, withPoster |
| `DELETE /api/asset-folders/[id]/posters/[title]` | total, matched/unmatched, withPoster |
| `POST /api/asset-folders/[id]/matches` | matched, unmatched |
| `DELETE /api/asset-folders/[id]/matches` | matched, unmatched |
| `POST /api/asset-folders/[id]/collections/match` | collections |

All 9 call sites are synchronous — `refreshFolderStats` runs inline after the primary write completes.

---

## 6. Asset folders page rework (`app/asset-folders/page.tsx`)

### Data source

No new API endpoint. The existing `GET /api/asset-folders` returns full `AssetFolder` rows, which will include the 5 new count columns automatically. The query uses `staleTime: 30_000` to avoid redundant refetches.

Mutations that call `refreshFolderStats` invalidate `["asset-folders"]` so counts refresh after each write. Mutations that also modify folder contents visible in the poster grid (delete title, create/clean empty folders) additionally invalidate `["posters", folderId]` — this is already the existing behaviour in the page and does not change.

### Card layout (per folder)

```
┌──────────────────────────────────────────┐
│ CardHeader                               │
│  [Film/Tv icon]  Folder Label  [⋯ menu] │
├──────────────────────────────────────────┤
│ CardContent                              │
│  /path/to/folder        [Movie badge]    │
│                                          │
│  ┌───────┬────────┬────────┬───────┬────┐│
│  │ Total │Matched │Unmatch.│Poster │Coll││
│  │  142  │  130   │   12   │  128  │  8 ││
│  └───────┴────────┴────────┴───────┴────┘│
└──────────────────────────────────────────┘
```

- **CardHeader**: type icon + folder label. Dropdown (`⋯`) in the `CardAction` slot.
- **Separator**
- **CardContent**: path + type badge on one row, then `StatsGrid className="grid-cols-3 sm:grid-cols-5"` with items: Total, Matched, Unmatched, With Poster, Collections.
- Folders list uses `max-w-2xl` (same constraint as before).

### Loading state

Replace the current `Loading…` spinner with skeleton cards using the same `SkeletonCard` + `Skeleton` pattern from `schedule/page.tsx`. Show 3 skeleton cards during initial load. Each skeleton card mirrors the final layout: skeleton title line in CardHeader, skeleton path+badge row and skeleton stats grid in CardContent.

### Dropdown actions (unchanged)

Edit, Create Empty Folders, Delete Empty Folders, Remove — same as current. Moved into `CardAction` slot in the header.

---

## 7. Files changed

| File | Change |
|---|---|
| `components/stats-grid.tsx` | New — extracted stats grid |
| `app/schedule/page.tsx` | Use `StatsGrid` in `CacheStatsRow` |
| `drizzle/migrations/0011_asset_folder_stats.sql` | New migration |
| `drizzle/migrations/meta/_journal.json` | Add journal entry idx 11 |
| `lib/schema.ts` | Add 5 count columns |
| `lib/folder-stats.ts` | New — `refreshFolderStats` helper |
| `lib/db.ts` | Startup backfill |
| `lib/sync.ts` | Call `refreshFolderStats` |
| `lib/plex-watcher.ts` | Call `refreshFolderStats` |
| `lib/plex-collection-sync.ts` | Call `refreshFolderStats` |
| `app/api/asset-folders/[id]/create-from-plex/route.ts` | Call `refreshFolderStats` |
| `app/api/asset-folders/[id]/clean-empty/route.ts` | Call `refreshFolderStats` |
| `app/api/asset-folders/[id]/posters/[title]/route.ts` | Call `refreshFolderStats` |
| `app/api/asset-folders/[id]/matches/route.ts` | Call `refreshFolderStats` (POST + DELETE) |
| `app/api/asset-folders/[id]/collections/match/route.ts` | Call `refreshFolderStats` |
| `app/asset-folders/page.tsx` | Card rework + skeleton loading |
