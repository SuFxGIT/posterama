# Schedule Page Polish — Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: ✅ Implemented**

**Goal:** Replace "Loading…" with skeleton cards, add `staleTime` to queries, and eliminate the `SUM(LENGTH(data))` table scan by maintaining an incremental `sizeBytes` counter.

**Architecture:** Three sequential tasks across four files. Task 1 adds the DB column + migration. Task 2 updates `lib/cache.ts` to maintain the counter incrementally. Task 3 updates `app/schedule/page.tsx` with skeleton components, `staleTime`, and the new poll interval.

**Tech Stack:** Next.js 16 App Router, TanStack Query v5, Drizzle ORM, better-sqlite3, shadcn/ui (Skeleton, Card, Separator)

---

### Task 1: Schema + Migration — add `sizeBytes` to `apiCacheStats`

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/schema.ts`
- Create: `drizzle/migrations/0010_cache_size_bytes.sql`

- [ ] **Step 1: Load skills**

  Read the following skill in full before proceeding:
  - `superpowers:drizzle-orm`

- [ ] **Step 2: Add `sizeBytes` column to `apiCacheStats` in `lib/schema.ts`**

  Replace the current `apiCacheStats` table definition (last ~5 lines of the file):

  ```ts
  // BEFORE
  export const apiCacheStats = sqliteTable("api_cache_stats", {
    name:   text("name").primaryKey(),
    hits:   integer("hits").notNull().default(0),
    misses: integer("misses").notNull().default(0),
  })

  // AFTER
  export const apiCacheStats = sqliteTable("api_cache_stats", {
    name:      text("name").primaryKey(),
    hits:      integer("hits").notNull().default(0),
    misses:    integer("misses").notNull().default(0),
    sizeBytes: integer("size_bytes").notNull().default(0),
  })
  ```

- [ ] **Step 3: Create migration file `drizzle/migrations/0010_cache_size_bytes.sql`**

  ```sql
  ALTER TABLE api_cache_stats ADD COLUMN size_bytes INTEGER NOT NULL DEFAULT 0;
  ```

  Existing rows default to 0. Accuracy rebuilds incrementally from the next `cacheSet` call onward — this is safe because `sizeBytes` is a display metric only.

- [ ] **Step 4: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors. If Drizzle complains about the schema, ensure `integer` and `text` imports are already present at the top of `lib/schema.ts` (they are — no new imports needed).

- [ ] **Step 5: Commit**

  ```bash
  git add lib/schema.ts drizzle/migrations/0010_cache_size_bytes.sql
  git commit -m "feat: add size_bytes column to api_cache_stats"
  ```

---

### Task 2: `lib/cache.ts` — incremental `sizeBytes` maintenance

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/cache.ts`

- [ ] **Step 1: Load skills**

  Read the following skill in full before proceeding:
  - `superpowers:drizzle-orm`

- [ ] **Step 2: Update `cacheSet` to read old length and delta-update `sizeBytes`**

  Replace the entire `cacheSet` function:

  ```ts
  // BEFORE
  export function cacheSet(
    cacheName: string,
    key: string,
    data: unknown,
    ttlMs: number
  ): void {
    const serialized = JSON.stringify(data)
    const expiresAt = Date.now() + ttlMs
    db.insert(apiCache)
      .values({ cacheName, key, data: serialized, expiresAt })
      .onConflictDoUpdate({
        target: [apiCache.cacheName, apiCache.key],
        set: { data: serialized, expiresAt },
      })
      .run()
  }

  // AFTER
  export function cacheSet(
    cacheName: string,
    key: string,
    data: unknown,
    ttlMs: number
  ): void {
    const serialized = JSON.stringify(data)
    const expiresAt = Date.now() + ttlMs

    // O(log n) indexed PK lookup — read current byte length before overwriting.
    // Two separate DB calls are safe: Node.js is single-threaded and better-sqlite3
    // serialises all writes, so no other writer can interleave between these two calls.
    const existing = db
      .select({ len: sql<number>`LENGTH(${apiCache.data})` })
      .from(apiCache)
      .where(and(eq(apiCache.cacheName, cacheName), eq(apiCache.key, key)))
      .get()
    const oldLen = existing?.len ?? 0

    db.insert(apiCache)
      .values({ cacheName, key, data: serialized, expiresAt })
      .onConflictDoUpdate({
        target: [apiCache.cacheName, apiCache.key],
        set: { data: serialized, expiresAt },
      })
      .run()

    const newLen = serialized.length
    db.insert(apiCacheStats)
      .values({ name: cacheName, hits: 0, misses: 0, sizeBytes: newLen })
      .onConflictDoUpdate({
        target: apiCacheStats.name,
        set: { sizeBytes: sql`${apiCacheStats.sizeBytes} + ${newLen} - ${oldLen}` },
      })
      .run()
  }
  ```

  Note: `cacheGet` already inserts into `apiCacheStats` without `sizeBytes` — this continues to work because Drizzle makes `.notNull().default(0)` columns optional in `$inferInsert`. No changes needed to `cacheGet`.

- [ ] **Step 3: Update `cacheFlush` to reset `sizeBytes`**

  Replace the `db.update(apiCacheStats)` call inside `cacheFlush` (add `sizeBytes: 0`):

  ```ts
  // BEFORE
  db.update(apiCacheStats)
    .set({ hits: 0, misses: 0 })
    .where(eq(apiCacheStats.name, cacheName))
    .run()

  // AFTER
  db.update(apiCacheStats)
    .set({ hits: 0, misses: 0, sizeBytes: 0 })
    .where(eq(apiCacheStats.name, cacheName))
    .run()
  ```

- [ ] **Step 4: Update `getAllCacheStats` to remove `SUM(LENGTH(data))`**

  Replace the entire `getAllCacheStats` function:

  ```ts
  // BEFORE
  export function getAllCacheStats(): CacheStats[] {
    return Object.entries(CACHE_REGISTRY).map(([name, config]) => {
      const stats = db
        .select()
        .from(apiCacheStats)
        .where(eq(apiCacheStats.name, name))
        .get()

      const keyStats = db
        .select({
          totalKeys: sql<number>`COUNT(*)`,
          sizeBytes: sql<number>`COALESCE(SUM(LENGTH(${apiCache.data})), 0)`,
        })
        .from(apiCache)
        .where(eq(apiCache.cacheName, name))
        .get()

      return {
        name,
        label: config.label,
        ttl: config.ttl,
        hits: stats?.hits ?? 0,
        misses: stats?.misses ?? 0,
        totalKeys: keyStats?.totalKeys ?? 0,
        sizeBytes: keyStats?.sizeBytes ?? 0,
      }
    })
  }

  // AFTER
  export function getAllCacheStats(): CacheStats[] {
    return Object.entries(CACHE_REGISTRY).map(([name, config]) => {
      const stats = db
        .select()
        .from(apiCacheStats)
        .where(eq(apiCacheStats.name, name))
        .get()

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
        sizeBytes: stats?.sizeBytes ?? 0,
      }
    })
  }
  ```

- [ ] **Step 5: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 6: Commit**

  ```bash
  git add lib/cache.ts
  git commit -m "perf: maintain sizeBytes incrementally in apiCacheStats, remove SUM(LENGTH) scan"
  ```

---

### Task 3: `app/schedule/page.tsx` — skeletons, `staleTime`, poll interval

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Modify: `app/schedule/page.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:shadcn`
  - `superpowers:tanstack-query`

- [ ] **Step 2: Add `Skeleton` import**

  Add to the existing import block at the top of `page.tsx`:

  ```ts
  import { Skeleton } from "@/components/ui/skeleton"
  ```

- [ ] **Step 3: Add skeleton components**

  Add the following skeleton components immediately before the `// ---------- helpers ----------` comment (i.e., at the top of the component section, after the import block). These are private components — no export needed.

  ```tsx
  // ---------- Skeleton components ----------

  function TaskSectionSkeleton() {
    return (
      <div className="flex flex-col gap-4">
        {/* Header row: title + description + button */}
        <div className="flex flex-row items-start justify-between gap-4">
          <div className="flex flex-col gap-0.5">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-3 w-48" />
          </div>
          <Skeleton className="h-8 w-20 shrink-0" />
        </div>
        {/* Schedule picker */}
        <Skeleton className="h-8 w-48" />
        {/* Footer row: run times */}
        <div className="flex items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <Skeleton className="h-3 w-40" />
            <Skeleton className="h-3 w-40" />
          </div>
        </div>
      </div>
    )
  }

  function CacheStatsRowSkeleton() {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-8 w-24" />
        </div>
        <div className="border divide-x grid grid-cols-3 sm:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="flex flex-col gap-0.5 p-3">
              <Skeleton className="h-3 w-10" />
              <Skeleton className="h-3 w-8" />
            </div>
          ))}
        </div>
      </div>
    )
  }

  function SkeletonCard({ children }: { children: React.ReactNode }) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>
            <Skeleton className="h-4 w-28" />
          </CardTitle>
        </CardHeader>
        <Separator />
        <CardContent>
          <div className="flex flex-col gap-6">
            {children}
          </div>
        </CardContent>
      </Card>
    )
  }

  function MetadataSkeleton() {
    return (
      <SkeletonCard>
        <TaskSectionSkeleton />
        <Separator />
        <TaskSectionSkeleton />
        <Separator />
        {/* CacheStatsRowSkeleton is unconditional: sizeBytes is always available
            once the stats row exists, and TMDB cache is always present in practice */}
        <CacheStatsRowSkeleton />
      </SkeletonCard>
    )
  }

  function PlexSkeleton() {
    return (
      <SkeletonCard>
        <TaskSectionSkeleton />
        <Separator />
        <TaskSectionSkeleton />
      </SkeletonCard>
    )
  }

  function ImageCacheSkeleton() {
    return (
      <SkeletonCard>
        <TaskSectionSkeleton />
      </SkeletonCard>
    )
  }
  ```

- [ ] **Step 4: Replace "Loading…" with skeleton render**

  In the `SchedulePage` return, replace:

  ```tsx
  {isLoading ? (
    <p className="text-xs text-muted-foreground">Loading…</p>
  ) : (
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
  ```

- [ ] **Step 5: Add `staleTime` to `["scheduled-tasks"]` query and update its comment**

  Replace the entire scheduled-tasks `useQuery` call:

  ```ts
  // BEFORE
  const { data: tasks = [], isLoading } = useQuery({
    queryKey: ["scheduled-tasks"],
    queryFn: async (): Promise<ScheduledTaskResponse[]> => {
      const r = await fetch("/api/schedule")
      if (!r.ok) throw new Error("Failed to load tasks")
      return (await r.json()) as ScheduledTaskResponse[]
    },
    // Poll at 2 s while any task is running; idle otherwise (window focus refetch still applies)
    refetchInterval: (query) => {
      const data = query.state.data as ScheduledTaskResponse[] | undefined
      return data?.some((t) => t.running) ? 2_000 : false
    },
  })

  // AFTER
  const { data: tasks = [], isLoading } = useQuery({
    queryKey: ["scheduled-tasks"],
    staleTime: 30_000,
    queryFn: async (): Promise<ScheduledTaskResponse[]> => {
      const r = await fetch("/api/schedule")
      if (!r.ok) throw new Error("Failed to load tasks")
      return (await r.json()) as ScheduledTaskResponse[]
    },
    // Poll at 2 s while any task is running; idle otherwise.
    // staleTime suppresses focus/reconnect refetches; refetchInterval fires independently.
    refetchInterval: (query) => {
      const data = query.state.data as ScheduledTaskResponse[] | undefined
      return data?.some((t) => t.running) ? 2_000 : false
    },
  })
  ```

- [ ] **Step 6: Add `staleTime` and update `refetchInterval` on `["cache-stats"]` query**

  Replace the entire cache-stats `useQuery` call:

  ```ts
  // BEFORE
  const { data: cacheStats = [] } = useQuery({
    queryKey: ["cache-stats"],
    queryFn: async (): Promise<CacheStats[]> => {
      const r = await fetch("/api/cache")
      if (!r.ok) throw new Error("Failed to load cache stats")
      return (await r.json()) as CacheStats[]
    },
    refetchInterval: 5_000,
  })

  // AFTER
  const { data: cacheStats = [] } = useQuery({
    queryKey: ["cache-stats"],
    staleTime: 60_000,
    queryFn: async (): Promise<CacheStats[]> => {
      const r = await fetch("/api/cache")
      if (!r.ok) throw new Error("Failed to load cache stats")
      return (await r.json()) as CacheStats[]
    },
    refetchInterval: 60_000,
  })
  ```

- [ ] **Step 7: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 8: Run lint**

  ```bash
  npm run lint
  ```

  Expected: no errors.

- [ ] **Step 9: Commit**

  ```bash
  git add app/schedule/page.tsx
  git commit -m "feat: replace Loading text with skeleton cards, add staleTime, reduce cache-stats poll"
  ```
