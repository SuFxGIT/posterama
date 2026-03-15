# API Response Cache Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cache TMDB API responses in SQLite, and surface cache stats + flush controls directly inside the Library Sync card on the Scheduled Tasks page — no new page or sidebar entry needed.

**Architecture:** A generic `lib/cache.ts` module wraps two new SQLite tables (`api_cache` and `api_cache_stats`). `lib/tmdb.ts` uses this module for all three endpoints (search, find, details). On the schedule page, Library Sync and Library Re-Sync are merged into a single card using the settings-page separator pattern (`flex flex-col gap-6` + `<Separator />`). A third section inside that card shows the TMDB cache stats as a bordered table row with a Flush button. Clear Thumbnail Cache stays its own separate card.

**Tech Stack:** Next.js App Router, drizzle-orm + better-sqlite3, TanStack Query v5, shadcn/ui (radix-lyra), lucide-react

---

## Skills by task

| Task | Skills to load |
|------|---------------|
| Task 1 — DB schema + migration | `drizzle-orm` — column types, composite primary key, migration format, `-->statement-breakpoint` convention, `_journal.json` |
| Task 2 — `lib/cache.ts` | `drizzle-orm` — select/insert/update/delete, `onConflictDoUpdate`, `sql` template for atomic increments, composite key targeting |
| Task 3 — `lib/tmdb.ts` | none *(plain TypeScript edits only)* |
| Task 4 — API routes | `nextjs-app-router-fundamentals` — route handler conventions, `force-dynamic`, `params: Promise<{name}>`, `NextResponse` |
| Task 5 — Refactor schedule page | `shadcn` — Card/Separator/Button/Spinner/Skeleton composition, icon rules, spacing; `tanstack-query` — `useQuery`, `useMutation`, `refetchInterval`, `isPending`/`variables` |

---

## Critical files

| File | Change |
|------|--------|
| `lib/schema.ts` | Add `apiCache` and `apiCacheStats` table definitions |
| `drizzle/migrations/0007_api_cache.sql` | Migration for both new tables |
| `drizzle/migrations/meta/_journal.json` | Add journal entry for migration 0007 |
| `lib/cache.ts` | NEW — `cacheGet`, `cacheSet`, `cacheFlush`, `getAllCacheStats`, `CACHE_REGISTRY` |
| `lib/tmdb.ts` | Wire `cacheGet`/`cacheSet` into `tmdbFetch` |
| `app/api/cache/route.ts` | NEW — `GET` returns all cache stats |
| `app/api/cache/[name]/flush/route.ts` | NEW — `POST` flushes a named cache |
| `app/schedule/page.tsx` | Merge Sync+Re-Sync into one card; add TMDB cache section; keep Clear Thumbnails separate |

---

## UI layout (schedule page after changes)

```
┌─ Library Sync ──────────────────────────────────────────────────────────┐
│  ⟳ Library Sync                        [⟳ Running…] [✕ Cancel]        │
│  Scan all asset folders and match unmatched poster dirs to TMDB.        │
│  [Every day at 3am ▼]                                                   │
│  ████████░░  47/120   Last: 2h ago ✓   Next: Mon 3:00am                │
├─────────────────────────────────────────────────────────────────────────┤
│  ↺ Library Re-sync                                  [▶ Run Now]         │
│  Re-sync all poster dirs, including already-matched titles.             │
│  [Disabled ▼]                                                           │
│  Last: Never   Next: —                                                  │
├─────────────────────────────────────────────────────────────────────────┤
│  TMDB API Cache                                     [Flush Cache]       │
│ ┌─────────┬─────────┬──────────┬──────────┬────────┬───────────┐       │
│ │ Hits    │ Misses  │ Hit rate │ Keys     │ Size   │ Requests  │       │
│ │ 1,204   │ 328     │ 78%      │ 342      │ 2.3 MB │ 1,532     │       │
│ └─────────┴─────────┴──────────┴──────────┴────────┴───────────┘       │
└─────────────────────────────────────────────────────────────────────────┘

┌─ Clear Thumbnail Cache ─────────────────────────────────────────────────┐
│  🗑 Clear Thumbnail Cache                           [▶ Run Now]         │
│  Delete all cached WebP thumbnails…                                     │
│  [Disabled ▼]        Last: Never   Next: —                              │
└─────────────────────────────────────────────────────────────────────────┘
```

---

### Task 1: DB schema + migration

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/schema.ts`
- Create: `drizzle/migrations/0007_api_cache.sql`
- Modify: `drizzle/migrations/meta/_journal.json`

- [ ] **Step 1: Load skills** — Read the `drizzle-orm` skill in full before proceeding.

- [ ] **Step 2: Read `lib/schema.ts` in full** before editing.

- [ ] **Step 3: Add table definitions to `lib/schema.ts`**

Add after the existing `scheduledTasks` table:

```ts
export const apiCache = sqliteTable(
  "api_cache",
  {
    cacheName: text("cache_name").notNull(),
    key:       text("key").notNull(),
    data:      text("data").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.cacheName, table.key] })]
)

export const apiCacheStats = sqliteTable("api_cache_stats", {
  name:   text("name").primaryKey(),
  hits:   integer("hits").notNull().default(0),
  misses: integer("misses").notNull().default(0),
})
```

`primaryKey` is already imported from `drizzle-orm/sqlite-core` — verify before editing.

- [ ] **Step 4: Create `drizzle/migrations/0007_api_cache.sql`**

```sql
CREATE TABLE `api_cache` (
	`cache_name` text NOT NULL,
	`key` text NOT NULL,
	`data` text NOT NULL,
	`expires_at` integer NOT NULL,
	PRIMARY KEY(`cache_name`, `key`)
);
--> statement-breakpoint
CREATE TABLE `api_cache_stats` (
	`name` text PRIMARY KEY NOT NULL,
	`hits` integer DEFAULT 0 NOT NULL,
	`misses` integer DEFAULT 0 NOT NULL
);
```

- [ ] **Step 5: Update `drizzle/migrations/meta/_journal.json`**

The Drizzle `migrate()` in `lib/db.ts` reads this journal to sequence migrations. Without an entry, `0007_api_cache.sql` will never run — both tables will be missing at runtime.

Add to the `entries` array after the `0006_messy_stick` entry:

```json
{
  "idx": 7,
  "version": "6",
  "when": 1742000000000,
  "tag": "0007_api_cache",
  "breakpoints": true
}
```

- [ ] **Step 6: Verify `npm run typecheck` passes**

- [ ] **Step 7: Commit**

```bash
git add lib/schema.ts drizzle/migrations/0007_api_cache.sql drizzle/migrations/meta/_journal.json
git commit -m "feat: add api_cache and api_cache_stats tables to schema"
```

---

### Task 2: `lib/cache.ts` — generic cache module

**Skills:** `drizzle-orm`

**Files:**
- Create: `lib/cache.ts`

- [ ] **Step 1: Load skills** — Read the `drizzle-orm` skill in full before proceeding (if not already loaded this session).

- [ ] **Step 2: Create `lib/cache.ts`**

```ts
// lib/cache.ts — server-only

import { and, eq, gt, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { apiCache, apiCacheStats } from "@/lib/schema"

// Registry of all named caches — add entries here when adding new external API caches
export const CACHE_REGISTRY: Record<string, { label: string; ttl: string }> = {
  tmdb: { label: "TMDB API", ttl: "Search 1h · Details & Find 24h" },
}

export type CacheStats = {
  name: string
  label: string
  ttl: string
  hits: number
  misses: number
  totalKeys: number
  sizeBytes: number
}

export function cacheGet(cacheName: string, key: string): unknown | null {
  const row = db
    .select()
    .from(apiCache)
    .where(
      and(
        eq(apiCache.cacheName, cacheName),
        eq(apiCache.key, key),
        gt(apiCache.expiresAt, Date.now())
      )
    )
    .get()

  if (row) {
    db.insert(apiCacheStats)
      .values({ name: cacheName, hits: 1, misses: 0 })
      .onConflictDoUpdate({
        target: apiCacheStats.name,
        set: { hits: sql`${apiCacheStats.hits} + 1` },
      })
      .run()
    return JSON.parse(row.data) as unknown
  }

  db.insert(apiCacheStats)
    .values({ name: cacheName, hits: 0, misses: 1 })
    .onConflictDoUpdate({
      target: apiCacheStats.name,
      set: { misses: sql`${apiCacheStats.misses} + 1` },
    })
    .run()
  return null
}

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

export function cacheFlush(cacheName: string): number {
  const result = db.delete(apiCache).where(eq(apiCache.cacheName, cacheName)).run()
  db.update(apiCacheStats)
    .set({ hits: 0, misses: 0 })
    .where(eq(apiCacheStats.name, cacheName))
    .run()
  return result.changes
}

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
```

- [ ] **Step 3: Verify `npm run typecheck` passes**

- [ ] **Step 4: Commit**

```bash
git add lib/cache.ts
git commit -m "feat: add generic SQLite-backed API response cache module"
```

---

### Task 3: Integrate cache into `lib/tmdb.ts`

**Skills:** none *(plain TypeScript edits only)*

**Files:**
- Modify: `lib/tmdb.ts`

- [ ] **Step 1: Read `lib/tmdb.ts` in full** before editing.

- [ ] **Step 2: Add cache import and constants**

Add the import at the very top of the file (before the `TMDB_BASE` constant — imports must precede all non-import statements):

```ts
import { cacheGet, cacheSet } from "@/lib/cache"
```

Then add these constants immediately after `TMDB_BASE`:

```ts
const CACHE_NAME = "tmdb"
const TTL_SHORT  = 60 * 60 * 1000        // 1 h — search results
const TTL_LONG   = 24 * 60 * 60 * 1000   // 24 h — ID lookups & details
```

- [ ] **Step 3: Replace `tmdbFetch` body to use cache**

```ts
async function tmdbFetch(
  path: string,
  params: Record<string, string>,
  apiKey: string,
  ttlMs: number = TTL_LONG
): Promise<unknown> {
  if (!apiKey) throw new TmdbConfigError()

  const cacheKey =
    path +
    "?" +
    Object.entries(params)
      .sort()
      .map(([k, v]) => `${k}=${v}`)
      .join("&")

  const cached = cacheGet(CACHE_NAME, cacheKey)
  if (cached !== null) return cached

  const url = new URL(`${TMDB_BASE}${path}`)
  url.searchParams.set("api_key", apiKey)
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v)
  }
  const res = await fetch(url.toString())
  if (!res.ok) throw new TmdbUpstreamError(res.status)
  const data = (await res.json()) as unknown
  cacheSet(CACHE_NAME, cacheKey, data, ttlMs)
  return data
}
```

- [ ] **Step 4: Pass `TTL_SHORT` to search calls**

In `searchMovies`: `await tmdbFetch("/3/search/movie", params, apiKey, TTL_SHORT)`
In `searchTv`: `await tmdbFetch("/3/search/tv", params, apiKey, TTL_SHORT)`

- [ ] **Step 5: Verify `npm run typecheck` passes**

- [ ] **Step 6: Commit**

```bash
git add lib/tmdb.ts
git commit -m "feat: cache TMDB API responses via lib/cache (1h search, 24h details)"
```

---

### Task 4: API routes — cache stats + flush

**Skills:** `nextjs-app-router-fundamentals`

**Files:**
- Create: `app/api/cache/route.ts`
- Create: `app/api/cache/[name]/flush/route.ts`

- [ ] **Step 1: Load skills** — Read the `nextjs-app-router-fundamentals` skill in full before proceeding.

- [ ] **Step 2: Create `app/api/cache/route.ts`**

```ts
export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { getAllCacheStats } from "@/lib/cache"

export async function GET() {
  const stats = getAllCacheStats()
  return NextResponse.json(stats)
}
```

- [ ] **Step 3: Create `app/api/cache/[name]/flush/route.ts`**

```ts
export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { cacheFlush, CACHE_REGISTRY } from "@/lib/cache"
import { logger } from "@/lib/logger"

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ name: string }> }
) {
  try {
    const { name } = await params
    if (!CACHE_REGISTRY[name]) {
      return NextResponse.json({ error: "Unknown cache" }, { status: 404 })
    }
    const flushed = cacheFlush(name)
    logger.info({ msg: "cache_flushed", cacheName: name, flushed })
    return NextResponse.json({ flushed })
  } catch (err) {
    logger.error({
      msg: "cache_flush_failed",
      err: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
```

- [ ] **Step 4: Verify `npm run typecheck` passes**

- [ ] **Step 5: Commit**

```bash
git add app/api/cache/route.ts app/api/cache/[name]/flush/route.ts
git commit -m "feat: add GET /api/cache and POST /api/cache/[name]/flush endpoints"
```

---

### Task 5: Refactor schedule page

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Modify: `app/schedule/page.tsx`

- [ ] **Step 1: Load skills** — Read the `shadcn` and `tanstack-query` skills in full before proceeding.

- [ ] **Step 2: Read `app/schedule/page.tsx` in full** before editing.

- [ ] **Step 3: Read `app/settings/page.tsx`** to confirm the separator pattern (`flex flex-col gap-6` + `<Separator />`).

- [ ] **Step 4: Rewrite `app/schedule/page.tsx`**

Key structural changes:
- **Remove `TaskCard`** (the old single-task card component)
- **Add `TaskSection`** — renders one task's controls without its own `<Card>` wrapper (description, run/cancel buttons, schedule picker, progress bar, run times)
- **Add `SyncCard`** — a single `<Card>` containing two `TaskSection`s (Library Sync + Library Re-sync) and a TMDB cache stats section, all separated by `<Separator />`
- **Add `ClearThumbnailsCard`** — the existing Clear Thumbnails task as its own standalone card (no merge needed)
- **Add `CacheStatsRow`** — the bordered table-like cache display
- Keep all existing props/logic for `isRunning`, `isCancelling`, `onRun`, `onCancel`, `onPatch`
- Add `useQuery` for cache stats (`refetchInterval: 5_000`) and `useMutation` for flush

Full rewrite of `app/schedule/page.tsx`:

```tsx
"use client"

import * as React from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Play, RefreshCw, RotateCcw, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Progress } from "@/components/ui/progress"
import { usePersistentMutation } from "@/hooks/use-persistent-mutation"
import { SCHEDULE_PRESETS } from "@/lib/schedule-presets"
import type { ScheduledTaskResponse } from "@/app/api/schedule/route"
import type { TaskProgress } from "@/lib/progress"
import type { CacheStats } from "@/lib/cache"

// ---------- helpers ----------

function getSelectValue(task: ScheduledTaskResponse): string {
  if (!task.enabled) return "disabled"
  const preset = SCHEDULE_PRESETS.find((p) => p.value === task.cronExpr)
  return preset ? preset.value : "custom"
}

function formatRelative(ts: number | null): string {
  if (!ts) return "Never"
  const diff = Date.now() - ts
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 1) return "Just now"
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function formatNextRun(nextRun: string | null): string {
  if (!nextRun) return "—"
  return new Date(nextRun).toLocaleString(undefined, {
    weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit",
  })
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function hitRate(hits: number, misses: number): string {
  const total = hits + misses
  if (total === 0) return "—"
  return `${Math.round((hits / total) * 100)}%`
}

// ---------- TaskSection (no Card wrapper — used inside a shared Card) ----------

type TaskSectionProps = {
  task: ScheduledTaskResponse
  icon: React.ElementType
  description: string
  isRunning: boolean
  isCancelling: boolean
  onRun: (id: string) => void
  onCancel: (id: string) => void
  onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string }) => void
}

function TaskSection({
  task, icon: Icon, description,
  isRunning, isCancelling, onRun, onCancel, onPatch,
}: TaskSectionProps) {
  const [localSelectValue, setLocalSelectValue] = React.useState(() => getSelectValue(task))
  const [customCron, setCustomCron] = React.useState(task.cronExpr)

  React.useEffect(() => {
    setLocalSelectValue(getSelectValue(task))
    setCustomCron(task.cronExpr)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.enabled, task.cronExpr])

  function handleSelectChange(value: string) {
    setLocalSelectValue(value)
    if (value === "disabled") {
      onPatch(task.id, { enabled: false })
    } else if (value !== "custom") {
      onPatch(task.id, { enabled: true, cronExpr: value })
    }
  }

  function handleCustomBlur() {
    if (customCron.trim()) {
      onPatch(task.id, { enabled: true, cronExpr: customCron.trim() })
    }
  }

  const { data: progress } = useQuery<TaskProgress | null>({
    queryKey: ["task-progress", task.id],
    queryFn: (): Promise<TaskProgress | null> =>
      fetch(`/api/schedule/${task.id}/progress`).then((r) => r.json()),
    enabled: isRunning,
    refetchInterval: 500,
    refetchIntervalInBackground: false,
  })

  const showProgress = isRunning && progress != null && progress.total > 0

  return (
    <div className="flex flex-col gap-4">
      {/* Header row: title + buttons */}
      <div className="flex flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Icon className="size-4" aria-hidden="true" />
            {task.label}
          </p>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        <div className="flex gap-1.5 shrink-0">
          <Button
            variant="outline"
            size="sm"
            disabled={isRunning}
            onClick={() => onRun(task.id)}
          >
            {isRunning ? (
              <><Spinner data-icon="inline-start" />Running…</>
            ) : (
              <><Play data-icon="inline-start" />Run Now</>
            )}
          </Button>
          {isRunning && (
            <Button
              variant="destructive"
              size="sm"
              disabled={isCancelling}
              onClick={() => onCancel(task.id)}
            >
              {isCancelling ? (
                <><Spinner data-icon="inline-start" />Cancelling…</>
              ) : (
                <><X data-icon="inline-start" />Cancel</>
              )}
            </Button>
          )}
        </div>
      </div>

      {/* Schedule picker */}
      <div className="flex items-center gap-3">
        <Select value={localSelectValue} onValueChange={handleSelectChange}>
          <SelectTrigger size="sm" className="w-48">
            <SelectValue placeholder="Select schedule" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="disabled">Disabled</SelectItem>
            {SCHEDULE_PRESETS.map((p) => (
              <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
            ))}
            <SelectItem value="custom">Custom</SelectItem>
          </SelectContent>
        </Select>
        {localSelectValue === "custom" && (
          <Input
            value={customCron}
            onChange={(e) => setCustomCron(e.target.value)}
            onBlur={handleCustomBlur}
            placeholder="0 3 * * *"
            className="w-36 font-mono text-xs"
            aria-label="Custom cron expression"
          />
        )}
      </div>

      {/* Bottom row: progress (left) + run times (right) */}
      <div className="flex items-end justify-between gap-4">
        <div className="flex-1">
          {showProgress && (
            <div className="flex flex-col gap-1.5">
              <Progress
                value={Math.round((progress!.current / progress!.total) * 100)}
                className="h-2"
              />
              <span className="text-xs text-muted-foreground">
                {progress!.current} / {progress!.total}
              </span>
            </div>
          )}
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Last run:</span>
            <span className="text-xs">{formatRelative(task.lastRunAt)}</span>
            {task.lastRunStatus === "success" && (
              <Badge variant="outline" className="text-xs">Success</Badge>
            )}
            {task.lastRunStatus === "error" && (
              <Badge variant="destructive" className="text-xs">Error</Badge>
            )}
          </div>
          {task.lastRunStatus === "error" && task.lastRunError && (
            <p className="text-xs text-destructive truncate max-w-48">{task.lastRunError}</p>
          )}
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Next run:</span>
            <span className="text-xs">{formatNextRun(task.nextRun)}</span>
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------- CacheStatsRow ----------

function CacheStatsRow({
  stat,
  onFlush,
  isFlushing,
}: {
  stat: CacheStats
  onFlush: () => void
  isFlushing: boolean
}) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">{stat.label} Cache</p>
        <Button
          variant="destructive"
          size="sm"
          disabled={isFlushing || stat.totalKeys === 0}
          onClick={onFlush}
        >
          {isFlushing ? <><Spinner data-icon="inline-start" />Flushing…</> : "Flush Cache"}
        </Button>
      </div>
      <div className="rounded-md border divide-x grid grid-cols-3 sm:grid-cols-6 text-xs">
        {[
          { label: "Hits",     value: stat.hits.toLocaleString() },
          { label: "Misses",   value: stat.misses.toLocaleString() },
          { label: "Hit rate", value: hitRate(stat.hits, stat.misses) },
          { label: "Keys",     value: stat.totalKeys.toLocaleString() },
          { label: "Size",     value: formatBytes(stat.sizeBytes) },
          { label: "Requests", value: (stat.hits + stat.misses).toLocaleString() },
        ].map(({ label, value }) => (
          <div key={label} className="flex flex-col gap-0.5 p-3">
            <span className="text-muted-foreground">{label}</span>
            <span className="font-medium tabular-nums">{value}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------- SyncCard (Library Sync + Re-Sync + TMDB cache) ----------

type SyncCardProps = {
  syncTask: ScheduledTaskResponse
  resyncTask: ScheduledTaskResponse
  tmdbCache: CacheStats | null
  isRunningSyncFor: (id: string) => boolean
  isCancelling: boolean
  cancelVariables: string | undefined
  onRun: (id: string) => void
  onCancel: (id: string) => void
  onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string }) => void
  onFlushTmdb: () => void
  isFlushingTmdb: boolean
}

const SYNC_DESCRIPTIONS: Record<string, string> = {
  "library-sync":   "Scan all asset folders and match unmatched poster directories to TMDB.",
  "library-resync": "Re-sync all poster directories, including already-matched titles. Slower than a standard sync.",
}

function SyncCard({
  syncTask, resyncTask, tmdbCache,
  isRunningSyncFor, isCancelling, cancelVariables,
  onRun, onCancel, onPatch,
  onFlushTmdb, isFlushingTmdb,
}: SyncCardProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <RefreshCw className="size-4" aria-hidden="true" />
          Library Sync
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-6">
          <TaskSection
            task={syncTask}
            icon={RefreshCw}
            description={SYNC_DESCRIPTIONS["library-sync"]!}
            isRunning={isRunningSyncFor(syncTask.id)}
            isCancelling={isCancelling && cancelVariables === syncTask.id}
            onRun={onRun}
            onCancel={onCancel}
            onPatch={onPatch}
          />
          <Separator />
          <TaskSection
            task={resyncTask}
            icon={RotateCcw}
            description={SYNC_DESCRIPTIONS["library-resync"]!}
            isRunning={isRunningSyncFor(resyncTask.id)}
            isCancelling={isCancelling && cancelVariables === resyncTask.id}
            onRun={onRun}
            onCancel={onCancel}
            onPatch={onPatch}
          />
          {tmdbCache && (
            <>
              <Separator />
              <CacheStatsRow
                stat={tmdbCache}
                onFlush={onFlushTmdb}
                isFlushing={isFlushingTmdb}
              />
            </>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

// ---------- ClearThumbnailsCard (standalone) ----------

function ClearThumbnailsCard({
  task,
  isRunning,
  isCancelling,
  onRun,
  onCancel,
  onPatch,
}: {
  task: ScheduledTaskResponse
  isRunning: boolean
  isCancelling: boolean
  onRun: (id: string) => void
  onCancel: (id: string) => void
  onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string }) => void
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Trash2 className="size-4" aria-hidden="true" />
          {task.label}
        </CardTitle>
        <CardDescription>
          Delete all cached WebP thumbnails. They will be regenerated automatically on next view.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <TaskSection
          task={task}
          icon={Trash2}
          description=""
          isRunning={isRunning}
          isCancelling={isCancelling}
          onRun={onRun}
          onCancel={onCancel}
          onPatch={onPatch}
        />
      </CardContent>
    </Card>
  )
}

// ---------- Page ----------

export default function SchedulePage() {
  const queryClient = useQueryClient()

  const { data: tasks = [], isLoading } = useQuery({
    queryKey: ["scheduled-tasks"],
    queryFn: (): Promise<ScheduledTaskResponse[]> =>
      fetch("/api/schedule").then((r) => {
        if (!r.ok) throw new Error("Failed to load tasks")
        return r.json() as Promise<ScheduledTaskResponse[]>
      }),
  })

  const { data: cacheStats = [] } = useQuery({
    queryKey: ["cache-stats"],
    queryFn: (): Promise<CacheStats[]> =>
      fetch("/api/cache").then((r) => {
        if (!r.ok) throw new Error("Failed to load cache stats")
        return r.json() as Promise<CacheStats[]>
      }),
    refetchInterval: 5_000,
  })

  const tmdbCache = cacheStats.find((c) => c.name === "tmdb") ?? null

  const patchMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { enabled?: boolean; cronExpr?: string } }) =>
      fetch(`/api/schedule/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }).then((r) => {
        if (!r.ok) throw new Error("Update failed")
        return r.json() as Promise<ScheduledTaskResponse>
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(
        ["scheduled-tasks"],
        (old: ScheduledTaskResponse[] | undefined) =>
          old ? old.map((t) => (t.id === data.id ? data : t)) : old,
      )
    },
    onError: () => toast.error("Failed to update schedule"),
  })

  const cancelMutation = useMutation({
    mutationFn: (id: string) =>
      fetch(`/api/schedule/${id}/cancel`, { method: "POST" }).then((r) => {
        if (!r.ok) throw new Error("Cancel failed")
        return r.json()
      }),
    onError: () => toast.error("Failed to cancel task"),
  })

  const flushTmdbMutation = useMutation({
    mutationFn: () =>
      fetch("/api/cache/tmdb/flush", { method: "POST" }).then((r) => {
        if (!r.ok) throw new Error("Flush failed")
        return r.json()
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["cache-stats"] })
      toast.success("TMDB cache flushed")
    },
    onError: () => toast.error("Failed to flush cache"),
  })

  const { mutate: runNow, isPendingFor } = usePersistentMutation<ScheduledTaskResponse>({
    storageKey: "posterama:pendingRunNow",
    mutationFn: (id) =>
      fetch(`/api/schedule/${id}/run`, { method: "POST" }).then((r) => {
        if (!r.ok) throw new Error("Run failed")
        return r.json() as Promise<ScheduledTaskResponse>
      }),
    onSuccess: (data, id) => {
      queryClient.setQueryData(
        ["scheduled-tasks"],
        (old: ScheduledTaskResponse[] | undefined) =>
          old ? old.map((t) => (t.id === id ? data : t)) : old,
      )
      toast.success("Task completed")
    },
    onError: () => toast.error("Task failed"),
  })

  const syncTask    = tasks.find((t) => t.id === "library-sync")
  const resyncTask  = tasks.find((t) => t.id === "library-resync")
  const clearTask   = tasks.find((t) => t.id === "clear-thumbnails")

  return (
    <div className="flex flex-1 flex-col min-h-svh">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium">Scheduled Tasks</h1>
      </header>

      <main id="main-content" className="flex-1 p-6">
        <div className="flex flex-col gap-6 max-w-2xl">
          {isLoading ? (
            <p className="text-xs text-muted-foreground">Loading…</p>
          ) : (
            <>
              {syncTask && resyncTask && (
                <SyncCard
                  syncTask={syncTask}
                  resyncTask={resyncTask}
                  tmdbCache={tmdbCache}
                  isRunningSyncFor={isPendingFor}
                  isCancelling={cancelMutation.isPending}
                  cancelVariables={cancelMutation.variables}
                  onRun={runNow}
                  onCancel={(id) => cancelMutation.mutate(id)}
                  onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
                  onFlushTmdb={() => flushTmdbMutation.mutate()}
                  isFlushingTmdb={flushTmdbMutation.isPending}
                />
              )}
              {clearTask && (
                <ClearThumbnailsCard
                  task={clearTask}
                  isRunning={isPendingFor(clearTask.id)}
                  isCancelling={cancelMutation.isPending && cancelMutation.variables === clearTask.id}
                  onRun={runNow}
                  onCancel={(id) => cancelMutation.mutate(id)}
                  onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
                />
              )}
            </>
          )}
        </div>
      </main>
    </div>
  )
}
```

**Notes on the rewrite:**
- `TaskSection` is the extracted per-task controls block — no `<Card>` wrapper
- `SyncCard` uses `flex flex-col gap-6` + `<Separator />` identical to the settings integrations card
- `ClearThumbnailsCard` wraps a single `TaskSection` in its own `<Card>`; the description is in `CardDescription` not duplicated in `TaskSection`
- `CacheStatsRow` renders a `rounded-md border divide-x` grid — bordered table-like display, 3 cols on mobile / 6 cols on sm+
- `tmdbCache` is conditionally rendered — if the cache stats query hasn't loaded yet, the section is hidden rather than showing a broken state

- [ ] **Step 5: Verify `npm run typecheck` and `npm run lint` pass**

- [ ] **Step 6: Commit**

```bash
git add app/schedule/page.tsx
git commit -m "feat: merge sync tasks into one card; add TMDB cache stats section"
```

---

## Verification

1. **Cache populates**: Open the Match Dialog for any unmatched folder and search. On the Scheduled Tasks page, the TMDB cache section should show `Misses > 0` and `Keys > 0`.

2. **Cache hit**: Repeat the same search. `Hits` should increment; no new request fires to `api.themoviedb.org`.

3. **Hit rate**: After a few hits, `Hit rate` shows a non-zero percentage; `Requests` = Hits + Misses.

4. **Flush**: Click "Flush Cache" in the TMDB cache section. `Keys` drops to 0, `Hits`/`Misses` reset. Button becomes disabled.

5. **Live refresh**: Trigger a library sync and watch the TMDB cache numbers update every 5 seconds without a page reload.

6. **Merged card separator**: Library Sync and Library Re-sync appear in the same card with a `<Separator />` between them and another `<Separator />` above the cache section.

7. **Clear Thumbnails**: Remains its own card, unaffected by the merge.

8. **Cancel still works**: Start a sync, click Cancel — task stops, Cancel button disappears.

9. **Type check**: `npm run typecheck` — no errors.
10. **Lint**: `npm run lint` — no errors.
