# Asset Folders Card Rework Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rework the asset folders page to display per-folder stats (Total, Matched, Unmatched, With Poster, Collections) inside Card components, backed by 5 new DB columns maintained by a shared `refreshFolderStats` helper called at all write sites.

**Architecture:** Five new integer columns are added to `asset_folders` via a Drizzle migration and kept up-to-date by `lib/folder-stats.ts#refreshFolderStats`, which is called synchronously after every write operation that changes folder contents across 9 call sites (route handlers + lib modules). A new `StatsGrid` component is extracted from the inline grid in `CacheStatsRow` and reused in both the schedule page and the new folder cards.

**Tech Stack:** Next.js App Router, Drizzle ORM + better-sqlite3, TanStack Query v5, shadcn/ui (Card, Skeleton, Badge, Separator, DropdownMenu), TypeScript strict mode.

---

## File Map

| File | Status |
|---|---|
| `drizzle/migrations/0011_asset_folder_stats.sql` | New |
| `drizzle/migrations/meta/_journal.json` | Modified |
| `lib/schema.ts` | Modified |
| `lib/folder-stats.ts` | New |
| `lib/startup.ts` | New |
| `instrumentation.ts` | New (or Modified if already exists) |
| `lib/sync.ts` | Modified |
| `lib/plex-watcher.ts` | Modified |
| `lib/plex-collection-sync.ts` | Modified |
| `app/api/asset-folders/[id]/create-from-plex/route.ts` | Modified |
| `app/api/asset-folders/[id]/clean-empty/route.ts` | Modified |
| `app/api/asset-folders/[id]/posters/[title]/route.ts` | Modified |
| `app/api/asset-folders/[id]/matches/route.ts` | Modified |
| `app/api/asset-folders/[id]/collections/match/route.ts` | Modified |
| `components/stats-grid.tsx` | New |
| `app/schedule/page.tsx` | Modified |
| `app/asset-folders/page.tsx` | Modified |

---

## Task 1: DB Migration

**Goal:** Add 5 integer stat columns to `asset_folders` table and register the migration.

**Skills:** `drizzle-orm`

- [ ] Load skills: read superpowers:drizzle-orm in full.
- [ ] Create `drizzle/migrations/0011_asset_folder_stats.sql` with the following content:
  ```sql
  ALTER TABLE asset_folders ADD COLUMN total_count INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE asset_folders ADD COLUMN matched_count INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE asset_folders ADD COLUMN unmatched_count INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE asset_folders ADD COLUMN with_poster_count INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE asset_folders ADD COLUMN collection_count INTEGER NOT NULL DEFAULT 0;
  ```
- [ ] Add a new entry to `drizzle/migrations/meta/_journal.json` after idx 10:
  ```json
  {
    "idx": 11,
    "version": "6",
    "when": 1742256000000,
    "tag": "0011_asset_folder_stats",
    "breakpoints": true
  }
  ```
- [ ] Update `lib/schema.ts` — add 5 columns to `assetFolders` after `updatedAt`:
  ```ts
  totalCount:       integer("total_count").notNull().default(0),
  matchedCount:     integer("matched_count").notNull().default(0),
  unmatchedCount:   integer("unmatched_count").notNull().default(0),
  withPosterCount:  integer("with_poster_count").notNull().default(0),
  collectionCount:  integer("collection_count").notNull().default(0),
  ```
- [ ] Run `npm run typecheck` — fix any errors before continuing.
- [ ] Commit: `feat: add asset_folder stats columns (migration 0011)`

---

## Task 2: `lib/folder-stats.ts`

**Goal:** Implement the `refreshFolderStats` helper that computes and persists all 5 counts for a given folder.

**Skills:** `drizzle-orm`

- [ ] Load skills: read superpowers:drizzle-orm in full.
- [ ] Create `lib/folder-stats.ts`:
  ```ts
  // lib/folder-stats.ts — server-only
  import { readdirSync, existsSync } from "fs"
  import { join } from "path"
  import { eq, count } from "drizzle-orm"
  import { db, getAssetFolderById } from "@/lib/db"
  import { assetFolders, posterMatches, plexCollections } from "@/lib/schema"
  import { POSTER_FILENAMES } from "@/lib/posters"
  import { logger } from "@/lib/logger"

  export function refreshFolderStats(folderId: string): void {
    const folder = getAssetFolderById(folderId)
    if (!folder) return

    let total = 0
    let withPoster = 0

    try {
      const entries = readdirSync(folder.path, { withFileTypes: true })
      const dirs = entries.filter((e) => e.isDirectory())
      total = dirs.length
      for (const e of dirs) {
        const hasP = POSTER_FILENAMES.some((name) =>
          existsSync(join(folder.path, e.name, name))
        )
        if (hasP) withPoster++
      }
    } catch (err) {
      logger.warn({
        msg: "folder_stats_readdir_failed",
        folderId,
        err: err instanceof Error ? err.message : String(err),
      })
      total = 0
      withPoster = 0
    }

    const matchedRow = db
      .select({ value: count() })
      .from(posterMatches)
      .where(eq(posterMatches.folderId, folderId))
      .get()
    const matched = matchedRow?.value ?? 0

    const collectionRow = db
      .select({ value: count() })
      .from(plexCollections)
      .where(eq(plexCollections.folderId, folderId))
      .get()
    const collections = collectionRow?.value ?? 0

    db.update(assetFolders)
      .set({
        totalCount:      total,
        matchedCount:    matched,
        unmatchedCount:  total - matched,
        withPosterCount: withPoster,
        collectionCount: collections,
      })
      .where(eq(assetFolders.id, folderId))
      .run()
  }
  ```
- [ ] Run `npm run typecheck` — fix any errors.
- [ ] Commit: `feat: add refreshFolderStats helper`

---

## Task 3: Startup Backfill via `lib/startup.ts` + `instrumentation.ts`

**Goal:** After migrations run at startup, backfill stats for all existing folders without introducing a circular import.

**Skills:** `drizzle-orm`

- [ ] Load skills: read superpowers:drizzle-orm in full.
- [ ] In `lib/db.ts`, add an import for `refreshFolderStats` **after** the existing imports (note: import must be placed carefully to avoid circular dependency — `folder-stats.ts` imports from `db.ts`, so use a lazy require inside the backfill block, or restructure to import `refreshFolderStats` as a separate step after `db` is exported). The safe approach: place the backfill **at the bottom** of `lib/db.ts` using a direct inline implementation referencing the already-exported `db`, importing `refreshFolderStats` from `@/lib/folder-stats` at the top of the file.

  > **Circular dependency note:** `lib/folder-stats.ts` imports `db` and `getAssetFolderById` from `lib/db.ts`. To avoid a circular import, do **not** import `refreshFolderStats` in `lib/db.ts`. Instead, duplicate the backfill inline in `lib/db.ts` using a simple `for` loop that queries all folder IDs and calls a locally-scoped inline helper — or, preferably, add the backfill in a new `lib/db-startup.ts` module imported by the Next.js server instrumentation hook. However, since the current codebase uses `lib/db.ts` directly (no instrumentation hook), the simplest safe approach is: move the backfill call to a separate module `lib/startup.ts` that imports both `lib/db.ts` and `lib/folder-stats.ts`, then call `initStartup()` from the existing server entry point.

  **Revised approach (no circular dep):**
  - [ ] Create `lib/startup.ts`:
    ```ts
    // lib/startup.ts — server-only. Call once at process start, after migrations.
    import { db } from "@/lib/db"
    import { assetFolders } from "@/lib/schema"
    import { refreshFolderStats } from "@/lib/folder-stats"
    import { logger } from "@/lib/logger"

    export function runStartupTasks(): void {
      const folders = db.select({ id: assetFolders.id }).from(assetFolders).all()
      logger.info({ msg: "startup_backfill_stats", count: folders.length })
      for (const { id } of folders) {
        refreshFolderStats(id)
      }
    }
    ```
  - [ ] Identify where the server process initialises. Check `instrumentation.ts` or `instrumentation.node.ts` if present; otherwise check `app/api/*/route.ts` for a top-level init pattern.

    > In this codebase `lib/db.ts` is the init module (imported by every route via `@/lib/db`). Since we cannot import from `folder-stats` there, look for `instrumentation.ts` at the project root or `src/` directory.

  - [ ] If `instrumentation.ts` exists: add `import { runStartupTasks } from "@/lib/startup"` and call `runStartupTasks()` inside the `register()` function for `nodejs` runtime.
  - [ ] If `instrumentation.ts` does **not** exist: create it at the project root:
    ```ts
    export async function register() {
      if (process.env.NEXT_RUNTIME === "nodejs") {
        const { runStartupTasks } = await import("@/lib/startup")
        runStartupTasks()
      }
    }
    ```
  - [ ] Run `npm run typecheck` — fix any errors.
  - [ ] Commit: `feat: backfill folder stats on startup`

---

## Task 4: Wire `refreshFolderStats` into All 9 Call Sites

**Goal:** Call `refreshFolderStats(id)` synchronously after every write that changes folder contents, across 9 locations.

**Skills:** `next-best-practices`, `drizzle-orm`

- [ ] Load skills: read superpowers:next-best-practices and superpowers:drizzle-orm in full.

**4a — `lib/sync.ts` (after `syncFolder` completes)**

- [ ] Add import: `import { refreshFolderStats } from "@/lib/folder-stats"`
- [ ] At the end of `syncFolder`, just before `return { matched, skipped, errors }`, add:
  ```ts
  refreshFolderStats(folderId)
  ```

**4b — `lib/plex-watcher.ts` (after each item is processed)**

- [ ] Add import: `import { refreshFolderStats } from "@/lib/folder-stats"`
- [ ] In `plexRecentlyAddedSync`, after the outer `for` loop over `pending` items completes (just before the final `logger.info({ msg: "plex_watcher_done" ... })`), collect unique folder IDs from `pending` and refresh each:
  ```ts
  const seenFolderIds = [...new Set(pending.map((p) => p.folder.id))]
  for (const fid of seenFolderIds) {
    refreshFolderStats(fid)
  }
  ```

**4c — `lib/plex-collection-sync.ts` (after stale cleanup loop)**

- [ ] Add import: `import { refreshFolderStats } from "@/lib/folder-stats"`
- [ ] After the stale cleanup loop (just before the final `logger.info({ msg: "plex_collection_sync_done" ... })`), refresh all folders that were synced:
  ```ts
  for (const folderId of syncedFolders) {
    refreshFolderStats(folderId)
  }
  // Also refresh folders that had items processed but weren't in syncedFolders
  const processedFolderIds = [...new Set(pending.map((p) => p.folder.id))]
  for (const fid of processedFolderIds) {
    if (!syncedFolders.has(fid)) refreshFolderStats(fid)
  }
  ```

**4d — `app/api/asset-folders/[id]/create-from-plex/route.ts`**

- [ ] Add import: `import { refreshFolderStats } from "@/lib/folder-stats"`
- [ ] After `logger.info({ msg: "plex_create_completed" ... })` and before `return NextResponse.json({ created, skipped })`, add:
  ```ts
  refreshFolderStats(id)
  ```

**4e — `app/api/asset-folders/[id]/clean-empty/route.ts`**

- [ ] Add import: `import { refreshFolderStats } from "@/lib/folder-stats"`
- [ ] After `logger.info({ msg: "clean_empty_completed" ... })` and before `return NextResponse.json({ deleted: emptyDirs.length })`, add:
  ```ts
  refreshFolderStats(id)
  ```

**4f — `app/api/asset-folders/[id]/posters/[title]/route.ts`**

- [ ] Add import: `import { refreshFolderStats } from "@/lib/folder-stats"`
- [ ] After `logger.info({ msg: "poster_deleted" ... })` and before the closing of the `try` block (just before `return new NextResponse(null, { status: 204 })`), add:
  ```ts
  refreshFolderStats(id)
  ```

**4g — `app/api/asset-folders/[id]/matches/route.ts` (POST handler)**

- [ ] Add import: `import { refreshFolderStats } from "@/lib/folder-stats"`
- [ ] In the `POST` handler, after `logger.info({ msg: "poster_matched" ... })` and before `return NextResponse.json(response)`, add:
  ```ts
  refreshFolderStats(id)
  ```

**4h — `app/api/asset-folders/[id]/matches/route.ts` (DELETE handler)**

- [ ] In the `DELETE` handler, after `logger.info({ msg: "poster_unmatched" ... })` and before `return new Response(null, { status: 204 })`, add:
  ```ts
  refreshFolderStats(id)
  ```

**4i — `app/api/asset-folders/[id]/collections/match/route.ts`**

- [ ] Add import: `import { refreshFolderStats } from "@/lib/folder-stats"`
- [ ] After `logger.info({ msg: "collection_matched" ... })` and before `return new NextResponse(null, { status: 204 })`, add:
  ```ts
  refreshFolderStats(id)
  ```

- [ ] Run `npm run typecheck` — fix any errors.
- [ ] Run `npm run lint` — fix any warnings.
- [ ] Commit: `feat: refresh folder stats at all 9 write call sites`

---

## Task 5: Extract `StatsGrid` Component

**Goal:** Extract the stats grid table from `CacheStatsRow` in `schedule/page.tsx` into a shared `components/stats-grid.tsx`, then update `CacheStatsRow` to use it.

**Skills:** `shadcn`, `web-design-guidelines`

- [ ] Load skills: read superpowers:shadcn and superpowers:web-design-guidelines in full.
- [ ] Create `components/stats-grid.tsx`:
  ```tsx
  import { cn } from "@/lib/utils"

  type StatsGridItem = { label: string; value: string }

  type StatsGridProps = {
    items: StatsGridItem[]
    className?: string
  }

  export function StatsGrid({ items, className }: StatsGridProps) {
    return (
      <div className={cn("border divide-x grid grid-cols-3 text-xs", className)}>
        {items.map(({ label, value }) => (
          <div key={label} className="flex flex-col gap-0.5 p-3">
            <span className="text-muted-foreground">{label}</span>
            <span className="font-medium tabular-nums">{value}</span>
          </div>
        ))}
      </div>
    )
  }
  ```
- [ ] Update `CacheStatsRow` in `app/schedule/page.tsx`:
  - Add import: `import { StatsGrid } from "@/components/stats-grid"`
  - Replace the inline `<div className="border divide-x grid grid-cols-3 sm:grid-cols-6 text-xs">…</div>` block with:
    ```tsx
    <StatsGrid
      className="sm:grid-cols-6"
      items={[
        { label: "Hits",     value: stat.hits.toLocaleString() },
        { label: "Misses",   value: stat.misses.toLocaleString() },
        { label: "Hit rate", value: hitRate(stat.hits, stat.misses) },
        { label: "Keys",     value: stat.totalKeys.toLocaleString() },
        { label: "Size",     value: formatBytes(stat.sizeBytes) },
        { label: "Requests", value: (stat.hits + stat.misses).toLocaleString() },
      ]}
    />
    ```
  - Verify: the schedule page must render identically to before (no visual change).
- [ ] Run `npm run typecheck` — fix any errors.
- [ ] Commit: `refactor: extract StatsGrid component, use in CacheStatsRow`

---

## Task 6: Rework `app/asset-folders/page.tsx`

**Goal:** Replace the flat row layout with Card components showing per-folder stats via `StatsGrid`, add skeleton loading state, move the dropdown into the `CardAction` slot, and add `staleTime` to the query.

**Skills:** `shadcn`, `tanstack-query`, `web-design-guidelines`

- [ ] Load skills: read superpowers:shadcn, superpowers:tanstack-query, and superpowers:web-design-guidelines in full.

**6a — Imports and query**

- [ ] Add Card-related imports:
  ```ts
  import { Card, CardHeader, CardTitle, CardAction, CardContent } from "@/components/ui/card"
  import { StatsGrid } from "@/components/stats-grid"
  import { Skeleton } from "@/components/ui/skeleton"
  ```
- [ ] Add `staleTime` to the `useQuery` call:
  ```ts
  const { data: folders = [], isLoading } = useQuery({
    queryKey: ["asset-folders"],
    queryFn: fetchFolders,
    staleTime: 30_000,
  })
  ```
- [ ] Invalidate `["asset-folders"]` in all three mutation `onSuccess` handlers (`cleanMutation`, `createMutation`, `deleteMutation`) so stats refresh after each write. The existing `deleteMutation` already invalidates `["asset-folders"]`; add the invalidation to `cleanMutation` and `createMutation` as well.

**6b — Skeleton card component**

- [ ] Add a `FolderSkeletonCard` component (local to the page, above `AssetFoldersPage`):
  ```tsx
  function FolderSkeletonCard() {
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            <Skeleton className="h-4 w-40" />
          </CardTitle>
        </CardHeader>
        <Separator />
        <CardContent>
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <Skeleton className="h-3 w-64" />
              <Skeleton className="h-5 w-16" />
            </div>
            <div className="border divide-x grid grid-cols-3 sm:grid-cols-5">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="flex flex-col gap-0.5 p-3">
                  <Skeleton className="h-3 w-10" />
                  <Skeleton className="h-3 w-8" />
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
    )
  }
  ```

**6c — Replace loading state**

- [ ] Replace the existing loading spinner:
  ```tsx
  // Before:
  {isLoading ? (
    <div className="flex items-center justify-center h-40">
      <p className="text-sm text-muted-foreground">Loading…</p>
    </div>
  ) : ...}

  // After:
  {isLoading ? (
    <div className="flex flex-col gap-4 max-w-2xl">
      <FolderSkeletonCard />
      <FolderSkeletonCard />
      <FolderSkeletonCard />
    </div>
  ) : ...}
  ```

**6d — Replace folder row with Card**

- [ ] Replace the `<div className="flex items-center gap-3 rounded-none border bg-card px-4 py-3">` row for each folder with a Card layout. The folder list container stays `<div className="flex flex-col gap-4 max-w-2xl">` (change `gap-2` to `gap-4` to match Card spacing):
  ```tsx
  <Card key={folder.id}>
    <CardHeader>
      <CardTitle className="flex items-center gap-2">
        {folder.type === "movie" ? (
          <Film className="size-4" aria-hidden="true" />
        ) : (
          <Tv className="size-4" aria-hidden="true" />
        )}
        {folder.label}
      </CardTitle>
      <CardAction>
        {(deleteMutation.isPending && deleteMutation.variables === folder.id) ||
         (cleanMutation.isPending && cleanMutation.variables === folder.id) ||
         (createMutation.isPending && createMutation.variables === folder.id) ? (
          <div className="flex size-8 items-center justify-center">
            <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
          </div>
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-8" aria-label={`Options for ${folder.label}`}>
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={() => openEdit(folder)}>
                  <Pencil />
                  Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => setCreateTarget(folder)}
                  disabled={parsePlexKeys(folder.plexLibraryKeys).length === 0}
                >
                  <FolderPlus />
                  Create Empty Folders
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setCleanTarget(folder)}>
                  <FolderX />
                  Delete Empty Folders
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                <DropdownMenuItem variant="destructive" onSelect={() => setDeleteTarget(folder)}>
                  <Trash2 />
                  Remove
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </CardAction>
    </CardHeader>
    <Separator />
    <CardContent>
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground truncate">{folder.path}</p>
          <Badge variant="secondary" className="shrink-0">
            {folder.type === "movie" ? "Movie" : "TV Show"}
          </Badge>
        </div>
        <StatsGrid
          className="sm:grid-cols-5"
          items={[
            { label: "Total",      value: folder.totalCount.toLocaleString() },
            { label: "Matched",    value: folder.matchedCount.toLocaleString() },
            { label: "Unmatched",  value: folder.unmatchedCount.toLocaleString() },
            { label: "With Poster", value: folder.withPosterCount.toLocaleString() },
            { label: "Collections", value: folder.collectionCount.toLocaleString() },
          ]}
        />
      </div>
    </CardContent>
  </Card>
  ```
- [ ] Remove the `size-5` icon classes from the Film/Tv icons (they are now `size-4` inside `CardTitle`).
- [ ] Ensure `key` is on `<Card>`, not on the old `<div>`.

**6e — Invalidate `["asset-folders"]` in mutations**

- [ ] In `cleanMutation.onSuccess`, add:
  ```ts
  void qc.invalidateQueries({ queryKey: ["asset-folders"] })
  ```
- [ ] In `createMutation.onSuccess`, add:
  ```ts
  void qc.invalidateQueries({ queryKey: ["asset-folders"] })
  ```
  (These already invalidate `["posters", id]` — keep those invalidations too.)

- [ ] Run `npm run typecheck` — fix any errors.
- [ ] Run `npm run lint` — fix any warnings.
- [ ] Commit: `feat: rework asset folders page with Card layout and StatsGrid`

---

## Task 7: Typecheck, Lint, and UI Review

**Goal:** Final verification that all types, lint rules, and visual conventions are correct.

**Skills:** `web-design-guidelines`

- [ ] Load skills: read superpowers:web-design-guidelines in full.
- [ ] Run `npm run typecheck` — zero errors required.
- [ ] Run `npm run lint` — zero warnings required.
- [ ] Review the updated `app/asset-folders/page.tsx` against `web-design-guidelines`:
  - Cards use `rounded-none` (inherited from the Card component — no override needed).
  - `Skeleton` components match the established pattern from `schedule/page.tsx`.
  - `StatsGrid` uses `text-xs` (inherited from Card's `text-xs/relaxed`) and `tabular-nums` for values.
  - `CardAction` slot is used correctly for the dropdown (not a custom wrapper).
  - `Separator` between header and content matches the `TaskCard` pattern in `schedule/page.tsx`.
- [ ] Verify `CacheStatsRow` on the schedule page renders identically after the `StatsGrid` extraction (no visual regression).
- [ ] Commit: `chore: final typecheck and lint pass for asset folders rework` (only if there are outstanding fixes; skip commit if no changes remain).
