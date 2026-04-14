# Schedule Page Polish — Design Spec

**Date:** 2026-03-18
**Status:** ✅ Implemented

## Overview

Three independent improvements to `app/schedule/page.tsx` and `lib/cache.ts`:

1. Replace "Loading…" text with skeleton cards during initial data fetch
2. Add `staleTime` to the scheduled-tasks query to eliminate unnecessary loading flashes on repeat visits
3. Maintain an incremental `sizeBytes` counter in `apiCacheStats` (eliminating `SUM(LENGTH(data))` table scan) and reduce the cache-stats poll from 5 s to 60 s

These are purely internal improvements — no new user-facing features, no API changes, no new routes.

---

## Issue 1 — Skeleton Loading State

### Affected files

- Modify: `app/schedule/page.tsx`

### Requirement

When `isLoading` is true on the `["scheduled-tasks"]` query, render skeleton cards instead of the current `<p className="text-xs text-muted-foreground">Loading…</p>`.

### Shape

Three skeleton cards matching the real card structure exactly, defined as small private components at the top of `page.tsx` (no separate file):

**`MetadataSkeleton`** — mirrors `SyncCard`
- Card chrome (`CardHeader` with title area, `Separator`, `CardContent`)
- Inside: two `TaskSectionSkeleton` rows separated by a `Separator`, then a `Separator`, then a `CacheStatsRowSkeleton`

**`CacheStatsRowSkeleton`** — mirrors `CacheStatsRow`:
- Outer: `flex flex-col gap-3`
- Header row: `flex items-center justify-between` containing label `Skeleton` (w-20 h-3) + button `Skeleton` (w-24 h-8)
- Grid: `border divide-x grid grid-cols-3 sm:grid-cols-6` with 6 cells, each cell `flex flex-col gap-0.5 p-3` containing label `Skeleton` (w-10 h-3) + value `Skeleton` (w-8 h-3)

**`PlexSkeleton`** — mirrors `PlexCard`
- Card chrome
- Inside: two `TaskSectionSkeleton` rows separated by a `Separator`

**`ImageCacheSkeleton`** — mirrors `ClearThumbnailsCard`
- Card chrome
- Inside: one `TaskSectionSkeleton` row

**`TaskSectionSkeleton`** — shared row shape mirroring `TaskSection`:
- Row 1 (header): outer `flex flex-row items-start justify-between gap-4`. Left side: `flex flex-col gap-0.5` containing title `Skeleton` (w-32 h-3) + description `Skeleton` (w-48 h-3). Right side: button `Skeleton` (w-20 h-8).
- Row 2 (schedule picker): `Skeleton` for select (w-48 h-8)
- Row 3 (footer): outer `flex items-end justify-between gap-4`. Left side: `flex flex-col gap-1` containing last-run `Skeleton` (w-40 h-3) + next-run `Skeleton` (w-40 h-3). Right side: empty (no progress skeleton needed).

### Rules

- Use `<Skeleton>` from `@/components/ui/skeleton` — no custom `animate-pulse` divs
- Layout classes must match the real card content exactly (same `flex flex-col gap-*`, same `flex items-center justify-between`)
- The card title row in each skeleton wraps the title `Skeleton` (w-28 h-4) inside `CardTitle` — matching the real `TaskCard`'s `CardHeader > CardTitle` composition. Does not include an icon.

### Render condition

Replace:
```tsx
{isLoading ? (
  <p className="text-xs text-muted-foreground">Loading…</p>
) : (
  <>…</>
)}
```
With:
```tsx
{isLoading ? (
  <>
    <MetadataSkeleton />
    <PlexSkeleton />
    <ImageCacheSkeleton />
  </>
) : (
  <>…</>
)}
```

---

## Issue 2 — `staleTime` on tasks query

### Affected files

- Modify: `app/schedule/page.tsx`

### Requirement

Add `staleTime: 30_000` to the `["scheduled-tasks"]` `useQuery` call.

```ts
const { data: tasks = [], isLoading } = useQuery({
  queryKey: ["scheduled-tasks"],
  staleTime: 30_000,      // ← add this
  queryFn: ...,
  refetchInterval: ...,   // existing — no change
})
```

**Why 30 s is safe:** `staleTime` and `refetchInterval` are orthogonal — `refetchInterval` fires on its own timer regardless of stale status. What `staleTime: 30_000` prevents is refetches triggered by window-focus and reconnect events. While a task is running, `refetchInterval: 2_000` polls continuously and keeps data current regardless of stale state. While idle, suppressing focus/reconnect refetches for 30 s is safe — cron schedules do not change in real time.

**No other query changes.** `["cache-stats"]` is addressed in Issue 3. `["task-progress", id]` polls at 500 ms while a task is running and must remain unchanged.

---

## Issue 3 — Incremental `sizeBytes` + 60 s poll

### Affected files

- Modify: `lib/schema.ts` — add `sizeBytes` column to `apiCacheStats`
- Create: `drizzle/migrations/0010_cache_size_bytes.sql`
- Modify: `lib/cache.ts` — update `cacheSet`, `cacheFlush`, `getAllCacheStats`
- Modify: `app/schedule/page.tsx` — change `refetchInterval` for `["cache-stats"]`

### Schema change

Add `sizeBytes integer not null default 0` to `apiCacheStats` in `lib/schema.ts`:

```ts
export const apiCacheStats = sqliteTable("api_cache_stats", {
  name:      text("name").primaryKey(),
  hits:      integer("hits").notNull().default(0),
  misses:    integer("misses").notNull().default(0),
  sizeBytes: integer("size_bytes").notNull().default(0),  // ← new
})
```

### Migration

`drizzle/migrations/0010_cache_size_bytes.sql`:
```sql
ALTER TABLE api_cache_stats ADD COLUMN size_bytes INTEGER NOT NULL DEFAULT 0;
```

For existing rows the column defaults to 0. Accuracy is restored incrementally from the next `cacheSet` call onward. This is acceptable — sizeBytes is a display metric, not a correctness invariant.

### `cacheSet` changes

Before the existing `apiCache` upsert, read the old row's `LENGTH(data)` for the specific `(cacheName, key)` composite PK (single-row, indexed lookup — O(log n)):

```ts
const existing = db
  .select({ len: sql<number>`LENGTH(${apiCache.data})` })
  .from(apiCache)
  .where(and(eq(apiCache.cacheName, cacheName), eq(apiCache.key, key)))
  .get()
const oldLen = existing?.len ?? 0
```

After the existing `apiCache` upsert, upsert `apiCacheStats` with the delta:

```ts
const newLen = serialized.length
db.insert(apiCacheStats)
  .values({ name: cacheName, hits: 0, misses: 0, sizeBytes: newLen })
  .onConflictDoUpdate({
    target: apiCacheStats.name,
    set: { sizeBytes: sql`${apiCacheStats.sizeBytes} + ${newLen} - ${oldLen}` },
  })
  .run()
```

- On first write (no existing stats row): `sizeBytes = newLen`
- On subsequent writes: `sizeBytes += (newLen - oldLen)` (delta may be negative if data shrank)
- `hits` and `misses` are set to 0 on insert only; the `onConflictDoUpdate` set clause does not touch them, so existing hit/miss counts are preserved

### `cacheFlush` changes

Extend the existing stats reset to also zero out `sizeBytes`:

```ts
db.update(apiCacheStats)
  .set({ hits: 0, misses: 0, sizeBytes: 0 })  // add sizeBytes: 0
  .where(eq(apiCacheStats.name, cacheName))
  .run()
```

### `getAllCacheStats` changes

Remove the `keyStats` sub-query's `SUM(LENGTH(...))` aggregate. Keep `COUNT(*)` for `totalKeys` (cheap index-only range scan on composite PK). Read `sizeBytes` from the existing `stats` row:

```ts
const keyCount = db
  .select({ totalKeys: sql<number>`COUNT(*)` })
  .from(apiCache)
  .where(eq(apiCache.cacheName, name))
  .get()

return {
  name,
  label: config.label,
  ttl: config.ttl,
  hits: stats?.hits ?? 0,
  misses: stats?.misses ?? 0,
  totalKeys: keyCount?.totalKeys ?? 0,
  sizeBytes: stats?.sizeBytes ?? 0,   // ← from stats row, not SUM(LENGTH)
}
```

### Poll interval change

In `app/schedule/page.tsx`, change the `["cache-stats"]` query's `refetchInterval` from `5_000` to `60_000`. Also add `staleTime: 60_000` to suppress focus/reconnect-triggered refetches, symmetrical with the tasks query in Issue 2.

### `CacheStats` type

`CacheStats` in `lib/cache.ts` is unchanged — `sizeBytes: number` already exists in the type.

---

## Out of scope

- No new routes
- No UI changes beyond the skeleton and poll interval
- No changes to `cacheGet` (it only updates hits/misses, not size)
- No tracking of `totalKeys` incrementally — COUNT(*) on the indexed PK is cheap enough
- No backfill of `sizeBytes` for existing rows — defaulting to 0 on migration is acceptable
