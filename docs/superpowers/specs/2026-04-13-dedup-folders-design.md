# Spec: Normalize Folders Task

**Status:** ✅ Implemented

## Overview

A new `normalize-folders` scheduled task that brings poster directory names into alignment with Plex canonical names. It handles two cases: (1) a single directory whose name differs from Plex's canonical name is **renamed** to match; (2) multiple directories mapped to the same TMDB ID are **merged** — the stale dir's poster is moved to the canonical dir, the stale dir is deleted from disk, and its `posterMatches` row is removed. Plex is the authoritative source for canonical names in both cases.

---

## 1. Core algorithm — `lib/normalize.ts` (new)

### Public API

```ts
export type NormalizeResult = {
  renamed: number     // single dirs renamed to match Plex canonical name
  merged: number      // stale dirs successfully merged into canonical
  skipped: number     // dirs/groups skipped (Plex unavailable or not configured)
  conflicts: number   // stale dirs skipped because both dirs have a poster
}

export async function normalizeFolders(
  signal?: AbortSignal,
  onProgress?: (current: number, total: number) => void
): Promise<NormalizeResult>
```

### Algorithm per asset folder

1. Load all asset folders from DB.
2. Total work units = number of folders. Call `onProgress(0, total)` once at start.
3. For each folder:
   a. Query all `posterMatches WHERE folder_id = ?`. Group rows by `tmdb_id`.
   b. Load global settings via `getSettings()`. Parse `parsePlexKeys(folder.plexLibraryKeys)` → `libraryKeys`. If `settings?.plexUrl`, `settings?.plexToken`, or `libraryKeys.length === 0` are absent/empty → log `{ msg: "normalize_skipped_no_plex", folderId }`, `onProgress(++current, total)`, continue. `folderType` = `folder.type as "movie" | "tv"`.
   c. Normalize: `const baseUrl = settings.plexUrl.replace(/\/+$/, "")`. Call `fetchPlexTmdbMap(baseUrl, settings.plexToken, libraryKeys, folderType)` to get `dirName → tmdbId`. Invert to `tmdbId → canonicalDirName`.
   d. **Merge pass** — duplicate groups (2+ rows for same `tmdbId`), sorted `tmdbId` ascending for deterministic order:
      - Look up `canonicalDirName` = `tmdbToDir.get(tmdbId)`. If absent → count all stale dirs in set as `skipped++`, log `{ msg: "normalize_skipped_not_in_plex", folderId, tmdbId }`, continue.
      - `staleDirs` = all dirs in the set except `canonicalDirName`. (If Plex has a canonical name that differs from every dir in the set, all are stale — handled by the "not in plex" check above.)
      - `canonicalPath = join(folder.path, canonicalDirName)`. If canonical dir does not exist on disk → `mkdirSync(canonicalPath, { recursive: true })` and upsert a `posterMatches` row for `canonicalDirName` (same `tmdbId`, `mediaType`, `matchSource: "plex"`, `matchedAt: Date.now()`).
      - For each stale dir (processed independently — a conflict on one stale dir does not block others in the same set):
        - `canonicalHasPoster` = check `existsSync(join(folder.path, canonicalDirName, f))` for each `f` in `POSTER_FILENAMES`.
        - `staleHasPoster` = same check for `staleDir`.
        - If both have a poster → `conflicts++`, log `{ msg: "normalize_conflict", folderId, canonical: canonicalDirName, stale: staleDir }`, skip this stale dir.
        - If stale has poster and canonical does not → `copyFileSync(stalePosterPath, join(canonicalPath, posterFilename))`, then immediately `unlinkSync(stalePosterPath)`. (Unlink before rmdir prevents partial-state: if rmdir subsequently fails, the poster is already gone from stale so the next run sees no conflict.)
        - Verify stale dir is empty: `readdirSync(join(folder.path, staleDir))` — if any files remain → log `{ msg: "normalize_stale_not_empty", folderId, staleDir }`, skip (do not delete).
        - `rmdirSync(join(folder.path, staleDir), { recursive: true })`.
        - `db.delete(posterMatches).where(and(eq(posterMatches.folderId, folderId), eq(posterMatches.title, staleDir))).run()`
        - `merged++`
   e. **Rename pass** — single-entry groups (exactly 1 row for the `tmdbId`) where `row.title !== canonicalDirName`:
      - Look up `canonicalDirName` = `tmdbToDir.get(tmdbId)`. If absent → skip (dir not found in Plex; leave it alone).
      - If `row.title === canonicalDirName` → already correct, skip.
      - `currentPath = join(folder.path, row.title)`, `canonicalPath = join(folder.path, canonicalDirName)`.
      - If canonical path already exists on disk → log `{ msg: "normalize_rename_blocked", folderId, current: row.title, canonical: canonicalDirName }`, skip (would clobber existing dir).
      - `renameSync(currentPath, canonicalPath)`.
      - Delete old row: `db.delete(posterMatches).where(and(eq(posterMatches.folderId, folderId), eq(posterMatches.title, row.title))).run()`
      - Insert new row: `db.insert(posterMatches).values({ folderId, title: canonicalDirName, tmdbId: row.tmdbId, mediaType: row.mediaType, matchSource: "plex", matchedAt: Date.now() }).run()` — `matchSource` is updated to `"plex"` because the rename confirms Plex now recognises this title.
      - `renamed++`
   f. If any merges or renames occurred for this folder → `refreshFolderStats(folderId)`.
   g. `onProgress(++current, total)`.
4. Return `{ renamed, merged, skipped, conflicts }`.

### Error handling

- `fetchPlexTmdbMap` network errors propagate — the task fails entirely. Callers (scheduler) catch this and record the error.
- `copyFileSync`/`unlinkSync`/`rmdirSync` errors in the merge pass: catch per stale dir, log `{ msg: "normalize_disk_error", folderId, staleDir, err }`, count as `skipped` (do not abort the whole run).
- `renameSync` errors in the rename pass: catch per dir, log `{ msg: "normalize_rename_error", folderId, dir: row.title, err }`, count as `skipped`.
- `signal?.throwIfAborted()` checked at the top of the per-folder loop.

---

## 2. Schema — `lib/schema.ts`

Add one column to `scheduledTasks`:

```ts
runAfterLibrarySync: integer("run_after_library_sync").notNull().default(0),
```

Full updated `scheduledTasks` table definition:

```ts
export const scheduledTasks = sqliteTable("scheduled_tasks", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  enabled: integer("enabled").notNull().default(0),
  cronExpr: text("cron_expr").notNull().default("0 3 * * *"),
  lastRunAt: integer("last_run_at"),
  lastRunStatus: text("last_run_status"),
  lastRunError: text("last_run_error"),
  runAfterLibrarySync: integer("run_after_library_sync").notNull().default(0),
})
```

---

## 3. DB Migration — `drizzle/migrations/0001_add_run_after_library_sync.sql`

```sql
ALTER TABLE `scheduled_tasks` ADD COLUMN `run_after_library_sync` integer NOT NULL DEFAULT 0;
```

---

## 4. DB seed — `lib/db.ts`

Insert `normalize-folders` in the seed block:

```ts
{ id: "normalize-folders", label: "Normalize Folders", enabled: 0, cronExpr: "0 5 * * *" },
```

Add a label-sync line:

```ts
db.update(scheduledTasks).set({ label: "Normalize Folders" }).where(eq(scheduledTasks.id, "normalize-folders")).run()
```

---

## 5. Scheduler — `lib/scheduler.ts`

### TASK_HANDLERS addition

```ts
"normalize-folders": (sig, onP) => normalizeFolders(sig, onP).then(() => undefined),
```

Import: `import { normalizeFolders } from "@/lib/normalize"`

### Mutex group

`normalize-folders` deletes and inserts rows in `posterMatches`. Per CLAUDE.md: *"Any new task that…writes to `posterMatches`/`mediaItems` must be added to the `"library"` group."* Add `"normalize-folders": "library"` to `TASK_MUTEX_GROUPS`.

### Auto-run after library sync

In `runTask`, after the handler resolves **and after the DB status update** for `library-sync` or `library-resync`, check and optionally chain:

```ts
// Only for library-sync and library-resync, after handler resolves and status is written:
if (id === "library-sync" || id === "library-resync") {
  const normalizeRow = db.select({ runAfterLibrarySync: scheduledTasks.runAfterLibrarySync })
    .from(scheduledTasks)
    .where(eq(scheduledTasks.id, "normalize-folders"))
    .get()
  if (normalizeRow?.runAfterLibrarySync) {
    void runTask("normalize-folders")
  }
}
```

This fires after the library-sync row is fully settled. It is fire-and-forget (`void`) and does not affect the original task's result or status. Because `normalize-folders` is in the `"library"` mutex group, if `library-sync`/`library-resync` is itself still occupying the group lock this chain call will simply queue behind it as normal.

---

## 6. API — validators + route

### `lib/validators.ts`

Add `runAfterLibrarySync` to `patchScheduledTaskSchema`:

```ts
export const patchScheduledTaskSchema = z.object({
  enabled: z.boolean().optional(),
  cronExpr: z.string().min(1).optional(),
  runAfterLibrarySync: z.boolean().optional(),
})
```

### `app/api/schedule/[id]/route.ts` — PATCH handler

Add to the `update` object construction:

```ts
if (parsed.data.runAfterLibrarySync !== undefined)
  update.runAfterLibrarySync = parsed.data.runAfterLibrarySync ? 1 : 0
```

### `app/api/schedule/route.ts` — `ScheduledTaskResponse` type

Add field:

```ts
runAfterLibrarySync: number   // 0 | 1 — matches DB integer column directly
```

Spread `...row` in both GET and PATCH responses already includes this automatically once the column is in the schema.

---

## 7. Schedule page UI — `app/schedule/page.tsx`

### `TaskSection` — new optional prop

```ts
extraControls?: React.ReactNode
```

Rendered between the schedule-picker row and the bottom run-times row.

### New `MaintenanceCard` component

Replaces the existing `ClearThumbnailsCard`. Contains two `TaskSection`s separated by a `Separator`:

1. **Normalize Folders** — `normalize-folders` task, with `extraControls` containing the auto-run checkbox.
2. **Clear Thumbnail Cache** — `clear-thumbnails` task, no `extraControls`.

Card icon: `Wrench` (lucide-react). Card title: `"Maintenance"`.

### Auto-run checkbox (inside `extraControls`)

```tsx
<div className="flex items-center gap-2">
  <Checkbox
    id="normalize-auto-run"
    checked={normalizeTask.runAfterLibrarySync === 1}
    onCheckedChange={(checked) =>
      onPatch(normalizeTask.id, { runAfterLibrarySync: !!checked })
    }
  />
  <label htmlFor="normalize-auto-run" className="text-xs text-muted-foreground cursor-pointer">
    Auto-run after library sync
  </label>
</div>
```

### `SYNC_DESCRIPTIONS` addition

```ts
"normalize-folders": "Rename and merge poster directories to match Plex canonical names. Renames mismatched single entries and merges duplicates that resolve to the same TMDB ID.",
```

### Skeleton

New `MaintenanceSkeleton` — same `SkeletonCard` wrapper with two `TaskSectionSkeleton`s and a `Separator` between them. Replaces `ImageCacheSkeleton`.

### Page component changes

- `ClearThumbnailsCard` removed; replaced by `MaintenanceCard`.
- Add `normalizeTask = tasks.find((t) => t.id === "normalize-folders")` alongside existing task lookups.
- Pass both `normalizeTask` and `clearTask` to `MaintenanceCard`.
- **Widen `TaskSectionProps.onPatch`** to `(id: string, patch: { enabled?: boolean; cronExpr?: string; runAfterLibrarySync?: boolean }) => void`. The `patchMutation.mutationFn` patch type must be widened identically. Without this, passing `{ runAfterLibrarySync: boolean }` from the checkbox is a TypeScript compile error.

---

## File map

| File | Change |
|------|--------|
| `lib/normalize.ts` | New — `normalizeFolders` function |
| `lib/schema.ts` | Add `runAfterLibrarySync` column to `scheduledTasks` |
| `drizzle/migrations/0001_add_run_after_library_sync.sql` | New migration |
| `lib/db.ts` | Seed `normalize-folders` task; label-sync line |
| `lib/scheduler.ts` | Register `normalize-folders` handler; auto-run chain after library sync tasks |
| `lib/validators.ts` | Add `runAfterLibrarySync` to `patchScheduledTaskSchema` |
| `app/api/schedule/route.ts` | Add `runAfterLibrarySync` to `ScheduledTaskResponse` type |
| `app/api/schedule/[id]/route.ts` | Handle `runAfterLibrarySync` in PATCH |
| `app/schedule/page.tsx` | Add `MaintenanceCard`; add `extraControls` prop to `TaskSection`; remove `ClearThumbnailsCard` |
