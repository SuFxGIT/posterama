# Spec: Dedup Folders Task

## Overview

A new `dedup-folders` scheduled task that detects and merges duplicate poster directories within each asset folder. Two directories are duplicates when they both have a `posterMatches` row pointing to the same TMDB ID. Plex is used as the canonical authority to determine which directory name is correct. The stale directory's poster file (if any) is moved to the canonical directory, the stale directory is deleted from disk, and its `posterMatches` row is removed.

---

## 1. Core algorithm — `lib/dedup.ts` (new)

### Public API

```ts
export type DedupResult = {
  merged: number      // stale dirs successfully merged
  skipped: number     // duplicate groups skipped (Plex unavailable or not configured)
  conflicts: number   // duplicate groups skipped because both dirs have a poster
}

export async function deduplicateFolders(
  signal?: AbortSignal,
  onProgress?: (current: number, total: number) => void
): Promise<DedupResult>
```

### Algorithm per asset folder

1. Load all asset folders from DB.
2. Total work units = number of folders. Call `onProgress(0, total)` once at start.
3. For each folder:
   a. Query `posterMatches WHERE folder_id = ?`. Group rows by `tmdb_id`. Any group with 2+ rows is a duplicate set.
   b. If no duplicate sets → `onProgress(++current, total)`, continue.
   c. Load global settings via `getSettings()`. Parse `parsePlexKeys(folder.plexLibraryKeys)` → `libraryKeys`. If `settings?.plexUrl`, `settings?.plexToken`, or `libraryKeys.length === 0` are absent/empty → log `{ msg: "dedup_skipped_no_plex", folderId }`, count all duplicate sets as `skipped++`, `onProgress(++current, total)`, continue. `folderType` = `folder.type as "movie" | "tv"`.
   d. Normalize: `const baseUrl = settings.plexUrl.replace(/\/+$/, "")`. Call `fetchPlexTmdbMap(baseUrl, settings.plexToken, libraryKeys, folderType)` to get `dirName → tmdbId`. Invert to `tmdbId → canonicalDirName`.
   e. For each duplicate set (sorted `tmdbId` ascending for deterministic order):
      - Look up `canonicalDirName` = `tmdbToDir.get(tmdbId)`. If absent → `skipped++`, log `{ msg: "dedup_skipped_not_in_plex", folderId, tmdbId }`, continue.
      - `staleDirs` = all dirs in the set except `canonicalDirName`. (canonicalDir may not be in the set at all — if Plex has a third name that is different from both duplicates, this is caught by "not in plex" above.)
      - For each stale dir:
        - `canonicalHasPoster` = check `existsSync(join(folder.path, canonicalDirName, f))` for each `f` in `POSTER_FILENAMES`.
        - `staleHasPoster` = same check for `staleDir`.
        - If both have poster → `conflicts++`, log `{ msg: "dedup_conflict", folderId, canonical: canonicalDirName, stale: staleDir }`, skip this stale dir.
        - If stale has poster and canonical does not → `copyFileSync(stalePosterPath, join(folder.path, canonicalDirName, posterFilename))`.
        - Verify stale dir is empty after removing the poster: `readdirSync(join(folder.path, staleDir))` should be empty or contain only the poster file just moved. If other files are present → log `{ msg: "dedup_stale_not_empty", folderId, staleDir }`, skip (do not delete).
        - `rmdirSync(join(folder.path, staleDir), { recursive: true })` — only reached when the dir is effectively empty (poster moved or never had one).
        - `db.delete(posterMatches).where(and(eq(posterMatches.folderId, folderId), eq(posterMatches.title, staleDir))).run()`
        - `merged++`
   f. If any merges occurred for this folder → `refreshFolderStats(folderId)`.
   g. `onProgress(++current, total)`.
4. Return `{ merged, skipped, conflicts }`.

### Error handling

- `fetchPlexTmdbMap` network errors propagate — the task fails entirely. Callers (scheduler) catch this and record the error.
- `copyFileSync`/`rmdirSync` errors: catch per stale dir, log `{ msg: "dedup_disk_error", folderId, staleDir, err }`, count as `skipped` (do not abort the whole run).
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

Insert `dedup-folders` in the seed block:

```ts
{ id: "dedup-folders", label: "Dedup Folders", enabled: 0, cronExpr: "0 5 * * *" },
```

Add a label-sync line:

```ts
db.update(scheduledTasks).set({ label: "Dedup Folders" }).where(eq(scheduledTasks.id, "dedup-folders")).run()
```

---

## 5. Scheduler — `lib/scheduler.ts`

### TASK_HANDLERS addition

```ts
"dedup-folders": (sig, onP) => deduplicateFolders(sig, onP).then(() => undefined),
```

Import: `import { deduplicateFolders } from "@/lib/dedup"`

### Mutex group

`dedup-folders` deletes rows from `posterMatches`. Per CLAUDE.md: *"Any new task that…writes to `posterMatches`/`mediaItems` must be added to the `"library"` group."* Add `"dedup-folders": "library"` to `TASK_MUTEX_GROUPS`.

### Auto-run after library sync

In `runTask`, after the handler resolves **and after the DB status update** for `library-sync` or `library-resync`, check and optionally chain:

```ts
// Only for library-sync and library-resync, after handler resolves and status is written:
if (id === "library-sync" || id === "library-resync") {
  const dedupRow = db.select({ runAfterLibrarySync: scheduledTasks.runAfterLibrarySync })
    .from(scheduledTasks)
    .where(eq(scheduledTasks.id, "dedup-folders"))
    .get()
  if (dedupRow?.runAfterLibrarySync) {
    void runTask("dedup-folders")
  }
}
```

This fires after the library-sync row is fully settled. It is fire-and-forget (`void`) and does not affect the original task's result or status. Because `dedup-folders` is in the `"library"` mutex group, if `library-sync`/`library-resync` is itself still occupying the group lock this chain call will simply queue behind it as normal.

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

1. **Dedup Folders** — `dedup-folders` task, with `extraControls` containing the auto-run checkbox.
2. **Clear Thumbnail Cache** — `clear-thumbnails` task, no `extraControls`.

Card icon: `Wrench` (lucide-react). Card title: `"Maintenance"`.

### Auto-run checkbox (inside `extraControls`)

```tsx
<div className="flex items-center gap-2">
  <Checkbox
    id="dedup-auto-run"
    checked={dedupTask.runAfterLibrarySync === 1}
    onCheckedChange={(checked) =>
      onPatch(dedupTask.id, { runAfterLibrarySync: !!checked })
    }
  />
  <label htmlFor="dedup-auto-run" className="text-xs text-muted-foreground cursor-pointer">
    Auto-run after library sync
  </label>
</div>
```

### `SYNC_DESCRIPTIONS` addition

```ts
"dedup-folders": "Merge duplicate poster directories that map to the same TMDB title. Uses Plex to determine the canonical folder name.",
```

### Skeleton

New `MaintenanceSkeleton` — same `SkeletonCard` wrapper with two `TaskSectionSkeleton`s and a `Separator` between them. Replaces `ImageCacheSkeleton`.

### Page component changes

- `ClearThumbnailsCard` removed; replaced by `MaintenanceCard`.
- Add `dedupTask = tasks.find((t) => t.id === "dedup-folders")` alongside existing task lookups.
- Pass both `dedupTask` and `clearTask` to `MaintenanceCard`.
- **Widen `TaskSectionProps.onPatch`** to `(id: string, patch: { enabled?: boolean; cronExpr?: string; runAfterLibrarySync?: boolean }) => void`. The `patchMutation.mutationFn` patch type must be widened identically. Without this, passing `{ runAfterLibrarySync: boolean }` from the checkbox is a TypeScript compile error.

---

## File map

| File | Change |
|------|--------|
| `lib/dedup.ts` | New — `deduplicateFolders` function |
| `lib/schema.ts` | Add `runAfterLibrarySync` column to `scheduledTasks` |
| `drizzle/migrations/0001_add_run_after_library_sync.sql` | New migration |
| `lib/db.ts` | Seed `dedup-folders` task; label-sync line |
| `lib/scheduler.ts` | Register `dedup-folders` handler; auto-run chain after library sync tasks |
| `lib/validators.ts` | Add `runAfterLibrarySync` to `patchScheduledTaskSchema` |
| `app/api/schedule/route.ts` | Add `runAfterLibrarySync` to `ScheduledTaskResponse` type |
| `app/api/schedule/[id]/route.ts` | Handle `runAfterLibrarySync` in PATCH |
| `app/schedule/page.tsx` | Add `MaintenanceCard`; add `extraControls` prop to `TaskSection`; remove `ClearThumbnailsCard` |
