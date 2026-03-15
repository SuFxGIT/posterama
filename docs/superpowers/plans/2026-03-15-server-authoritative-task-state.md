# Server-Authoritative Task Running State Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace client-side localStorage tracking of running tasks with a `running: boolean` field on the server response, so the schedule page always reflects true server state — surviving browser refreshes with no stale state. Delete `usePersistentMutation` entirely by replacing all remaining usages with plain `useMutation`.

**Architecture:** Export `isTaskRunning(id)` from `lib/scheduler.ts` (checks the `runPromises` map). All four `ScheduledTaskResponse` construction sites include `running: isTaskRunning(id)`. The schedule page switches to plain `useMutation` with an optimistic `running: true` update on fire, and polls `/api/schedule` at 2 s while any task is running (idle otherwise). The other two consumers of `usePersistentMutation` (`asset-folders/page.tsx` and `poster-grid.tsx`) use it only for quick CRUD operations (delete/clean/create) — these re-fire on refresh unnecessarily and are replaced with plain `useMutation`. Once all three call-sites are migrated, the hook file is deleted.

**Tech Stack:** Next.js App Router, TanStack Query v5, shadcn/ui (radix-lyra), lucide-react

---

## Skills by task

| Task | Skills to load |
|------|---------------|
| Task 1 — Server: expose running state | `nextjs-app-router-fundamentals` |
| Task 2 — Client: refactor schedule page | `tanstack-query`, `shadcn` |
| Task 3 — Replace remaining `usePersistentMutation` usages + delete hook | `tanstack-query`, `shadcn` |

---

## Critical files

| File | Change |
|------|--------|
| `lib/scheduler.ts` | Export `isTaskRunning(id)` |
| `app/api/schedule/route.ts` | Add `running: boolean` to `ScheduledTaskResponse` type + GET handler |
| `app/api/schedule/[id]/route.ts` | Add `running` to PATCH response |
| `app/api/schedule/[id]/run/route.ts` | Add `running` to run response |
| `app/schedule/page.tsx` | Replace `usePersistentMutation`, add dynamic `refetchInterval`, optimistic update, simplify card props |
| `components/poster-grid.tsx` | Replace `usePersistentMutation` → `useMutation` for `deleteMutation` |
| `app/asset-folders/page.tsx` | Replace `usePersistentMutation` → `useMutation` for `deleteMutation`, `cleanMutation`, `createMutation` |
| `hooks/use-persistent-mutation.ts` | **Delete** — all usages migrated |

---

## How it works after this change

```
User clicks "Run Now"
  → useMutation.onMutate: optimistically set task.running = true in cache
  → Button immediately shows "Running…", progress polling starts
  → POST /api/schedule/{id}/run (awaits task, returns when done)
  → refetchInterval: 2 000 ms kicks in (because tasks.some(t => t.running) === true)
  → Server sends task.running = true in each poll response
  → Task finishes → onSuccess: update cache with server response (running: false)
  → Button returns to "Run Now"

User refreshes browser mid-task
  → Page loads, first useQuery fires immediately
  → Server returns task.running = true (runPromises.has(id) === true)
  → Button shows "Running…", progress polling starts — no localStorage needed
  → refetchInterval: 2 000 ms continues polling
  → Task finishes → next poll returns running: false → button returns to "Run Now"
```

---

### Task 1: Server — expose running state

**Skills:** `nextjs-app-router-fundamentals`

**Files:**
- Modify: `lib/scheduler.ts`
- Modify: `app/api/schedule/route.ts`
- Modify: `app/api/schedule/[id]/route.ts`
- Modify: `app/api/schedule/[id]/run/route.ts`

- [ ] **Step 1: Load skills** — Read the `nextjs-app-router-fundamentals` skill in full before proceeding.

- [ ] **Step 2: Read all four files** listed above in full before editing any of them.

- [ ] **Step 3: Export `isTaskRunning` from `lib/scheduler.ts`**

Add after the `runPromises` const declaration (around line 35):

```ts
export function isTaskRunning(id: string): boolean {
  return runPromises.has(id)
}
```

- [ ] **Step 4: Update `ScheduledTaskResponse` type in `app/api/schedule/route.ts`**

Add `running: boolean` to the type, import `isTaskRunning`, and include it in the GET response:

```ts
export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { scheduledTasks } from "@/lib/schema"
import { computeNextRun } from "@/lib/schedule-presets"
import { isTaskRunning } from "@/lib/scheduler"
import { logger } from "@/lib/logger"

export type ScheduledTaskResponse = {
  id: string
  label: string
  enabled: number
  cronExpr: string
  lastRunAt: number | null
  lastRunStatus: string | null
  lastRunError: string | null
  nextRun: string | null
  running: boolean
}

export async function GET() {
  try {
    const rows = db.select().from(scheduledTasks).all()
    const result: ScheduledTaskResponse[] = rows.map((row) => ({
      ...row,
      nextRun: computeNextRun(row.enabled, row.cronExpr),
      running: isTaskRunning(row.id),
    }))
    return NextResponse.json(result)
  } catch (err) {
    logger.error({ msg: "schedule_get_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
```

- [ ] **Step 5: Update `app/api/schedule/[id]/route.ts` PATCH response**

Import `isTaskRunning` and add `running` to the result object:

```ts
import { isTaskRunning } from "@/lib/scheduler"
```

In the result construction (replace the existing `result` object):

```ts
const result: ScheduledTaskResponse = {
  ...row,
  nextRun: computeNextRun(row.enabled, row.cronExpr),
  running: isTaskRunning(id),
}
```

- [ ] **Step 6: Update `app/api/schedule/[id]/run/route.ts` run response**

Import `isTaskRunning` and add `running` to the result (after `await runTask(id)` returns, the task is finished so `isTaskRunning(id)` will be `false`):

```ts
import { runTask, isTaskRunning } from "@/lib/scheduler"
```

In the result construction:

```ts
const result: ScheduledTaskResponse = {
  ...row,
  nextRun: computeNextRun(row.enabled, row.cronExpr),
  running: isTaskRunning(id),
}
```

- [ ] **Step 7: Verify `npm run typecheck` passes**

- [ ] **Step 8: Commit**

```bash
git add lib/scheduler.ts app/api/schedule/route.ts app/api/schedule/[id]/route.ts app/api/schedule/[id]/run/route.ts
git commit -m "feat: expose isTaskRunning on ScheduledTaskResponse for server-authoritative UI state"
```

---

### Task 2: Client — refactor schedule page + cleanup

**Skills:** `tanstack-query`, `shadcn`

**Files:**
- Modify: `app/schedule/page.tsx`
- Delete: `hooks/use-persistent-mutation.ts`

- [ ] **Step 1: Load skills** — Read the `tanstack-query` and `shadcn` skills in full before proceeding.

- [ ] **Step 2: Read `app/schedule/page.tsx` in full** before editing.

- [ ] **Step 3: Confirm `hooks/use-persistent-mutation.ts` is still used elsewhere**

```bash
grep -r "use-persistent-mutation" /mnt/user/projects/git/posterama --include="*.ts" --include="*.tsx" -l
```

The hook is used by `poster-grid.tsx` and `app/asset-folders/page.tsx` in addition to `app/schedule/page.tsx`. **Do not delete it yet** — Task 3 handles those two files and deletes the hook.

- [ ] **Step 4: Rewrite `app/schedule/page.tsx`**

Key changes from current version:
- **Remove** `usePersistentMutation` import and usage
- **Add** dynamic `refetchInterval` to the tasks query: `2_000` ms while any task is running, `false` otherwise
- **Add** `runNowMutation` (plain `useMutation`) with an `onMutate` optimistic update that sets `running: true` for the target task
- **Remove** `isRunningSyncFor` prop from `SyncCard` — use `syncTask.running` / `resyncTask.running` directly
- **Change** `isRunning` props on all `TaskSection` and card components to use `task.running`

Full rewrite:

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
  isCancelling: boolean
  onRun: (id: string) => void
  onCancel: (id: string) => void
  onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string }) => void
}

function TaskSection({
  task, icon: Icon, description,
  isCancelling, onRun, onCancel, onPatch,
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
    enabled: task.running,
    refetchInterval: 500,
    refetchIntervalInBackground: false,
  })

  const showProgress = task.running && progress != null && progress.total > 0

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
            disabled={task.running}
            onClick={() => onRun(task.id)}
          >
            {task.running ? (
              <><Spinner data-icon="inline-start" />Running…</>
            ) : (
              <><Play data-icon="inline-start" />Run Now</>
            )}
          </Button>
          {task.running && (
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
  isCancelling, cancelVariables,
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
  isCancelling,
  onRun,
  onCancel,
  onPatch,
}: {
  task: ScheduledTaskResponse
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
    // Poll at 2 s while any task is running; idle otherwise (window focus refetch still applies)
    refetchInterval: (query) => {
      const data = query.state.data as ScheduledTaskResponse[] | undefined
      return data?.some((t) => t.running) ? 2_000 : false
    },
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
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["scheduled-tasks"] })
    },
    onError: () => toast.error("Failed to cancel task"),
  })

  const runNowMutation = useMutation({
    mutationFn: (id: string) =>
      fetch(`/api/schedule/${id}/run`, { method: "POST" }).then((r) => {
        if (!r.ok) throw new Error("Run failed")
        return r.json() as Promise<ScheduledTaskResponse>
      }),
    // Optimistically mark the task as running so the button flips immediately.
    // Cancel any in-flight background polls first — otherwise a poll that lands
    // between onMutate and the POST reaching the server would overwrite the
    // optimistic running: true with a stale running: false from the GET response.
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ["scheduled-tasks"] })
      queryClient.setQueryData(
        ["scheduled-tasks"],
        (old: ScheduledTaskResponse[] | undefined) =>
          old?.map((t) => (t.id === id ? { ...t, running: true } : t))
      )
    },
    onSuccess: (data) => {
      // Replace the task with the server's completed state (running: false + updated lastRunAt)
      queryClient.setQueryData(
        ["scheduled-tasks"],
        (old: ScheduledTaskResponse[] | undefined) =>
          old ? old.map((t) => (t.id === data.id ? data : t)) : old,
      )
      toast.success("Task completed")
    },
    onError: (_err, id) => {
      // Revert optimistic update and refetch true state
      void queryClient.invalidateQueries({ queryKey: ["scheduled-tasks"] })
      toast.error("Task failed")
    },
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
                  isCancelling={cancelMutation.isPending}
                  cancelVariables={cancelMutation.variables}
                  onRun={(id) => runNowMutation.mutate(id)}
                  onCancel={(id) => cancelMutation.mutate(id)}
                  onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
                  onFlushTmdb={() => flushTmdbMutation.mutate()}
                  isFlushingTmdb={flushTmdbMutation.isPending}
                />
              )}
              {clearTask && (
                <ClearThumbnailsCard
                  task={clearTask}
                  isCancelling={cancelMutation.isPending && cancelMutation.variables === clearTask.id}
                  onRun={(id) => runNowMutation.mutate(id)}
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

- [ ] **Step 5: Verify the rewritten page has no `usePersistentMutation` import**

The rewritten page above does not import `usePersistentMutation`. The hook file itself is NOT deleted — Task 3 handles the remaining usages and deletion.

- [ ] **Step 6: Verify `npm run typecheck` and `npm run lint` pass**

- [ ] **Step 7: Commit**

```bash
git add app/schedule/page.tsx
git commit -m "feat: derive task running state from server; replace usePersistentMutation on schedule page"
```

---

### Task 3: Replace remaining `usePersistentMutation` usages + delete hook

**Skills:** `tanstack-query`, `shadcn`

**Files:**
- Modify: `components/poster-grid.tsx`
- Modify: `app/asset-folders/page.tsx`
- Delete: `hooks/use-persistent-mutation.ts`

- [ ] **Step 1: Load skills** — Read the `tanstack-query` and `shadcn` skills in full before proceeding (if not already loaded this session).

- [ ] **Step 2: Read both files in full** before editing.

- [ ] **Step 3: Update `components/poster-grid.tsx`**

Replace the `usePersistentMutation` import with `useMutation`:

```ts
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
```

Remove the `usePersistentMutation` import line entirely.

Replace `deleteMutation` declaration:

```ts
const deleteMutation = useMutation({
  mutationFn: (title: string) => deletePosterTitle(folderId, title),
  onSuccess: () => {
    toast.success("Title deleted")
    void qc.invalidateQueries({ queryKey: ["posters", folderId] })
    setPendingDelete(null)
  },
  onError: () => {
    toast.error("Failed to delete title")
    setPendingDelete(null)
  },
})
```

In the `AlertDialogAction` inside the delete confirmation dialog, replace the two `usePersistentMutation`-specific usages:

```tsx
<AlertDialogAction
  variant="destructive"
  disabled={deleteMutation.isPending}
  onClick={() => { if (pendingDelete) deleteMutation.mutate(pendingDelete) }}
>
  {deleteMutation.isPending ? "Deleting…" : "Delete"}
</AlertDialogAction>
```

- [ ] **Step 4: Update `app/asset-folders/page.tsx`**

Replace the `usePersistentMutation` import with `useMutation`:

```ts
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
```

Remove the `usePersistentMutation` import line entirely. Also remove `Loader2` from the lucide-react import if it is only used for the spinner (replace with `Spinner` from shadcn, or keep `Loader2` — both work; match the existing icon import style).

Replace all three mutation declarations:

```ts
const deleteMutation = useMutation({
  mutationFn: (id: string) => deleteFolder(id),
  onSuccess: () => {
    toast.success("Folder deleted")
    void qc.invalidateQueries({ queryKey: ["asset-folders"] })
    setDeleteTarget(null)
  },
  onError: () => { toast.error("Failed to delete folder") },
})

const cleanMutation = useMutation({
  mutationFn: async (id: string) => {
    const res = await fetch(`/api/asset-folders/${id}/clean-empty`, { method: "POST" })
    if (!res.ok) throw new Error("Failed to clean empty folders")
    return res.json() as Promise<{ deleted: number }>
  },
  onSuccess: ({ deleted }, id) => {
    toast.success(
      deleted > 0
        ? `Deleted ${deleted} empty folder${deleted === 1 ? "" : "s"}`
        : "No empty folders found"
    )
    void qc.invalidateQueries({ queryKey: ["posters", id] })
    setCleanTarget(null)
  },
  onError: () => { toast.error("Failed to clean empty folders") },
})

const createMutation = useMutation({
  mutationFn: async (id: string) => {
    const res = await fetch(`/api/asset-folders/${id}/create-from-plex`, { method: "POST" })
    if (!res.ok) {
      const err = (await res.json()) as { error: string }
      throw new Error(err.error)
    }
    return res.json() as Promise<{ created: number; skipped: number }>
  },
  onSuccess: ({ created }, id) => {
    toast.success(
      created > 0
        ? `Created ${created} folder${created === 1 ? "" : "s"}`
        : "No new folders to create"
    )
    void qc.invalidateQueries({ queryKey: ["posters", id] })
    setCreateTarget(null)
  },
  onError: () => { toast.error("Failed to create folders") },
})
```

Replace the per-folder pending check in the folder list row (the `isPendingFor` calls) with `variables`-based checks:

```tsx
{(deleteMutation.isPending && deleteMutation.variables === folder.id) ||
 (cleanMutation.isPending && cleanMutation.variables === folder.id) ||
 (createMutation.isPending && createMutation.variables === folder.id) ? (
  <div className="flex size-8 items-center justify-center">
    <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
  </div>
) : (
  // ...DropdownMenu unchanged...
)}
```

Replace `isPendingFor` in the three confirmation dialogs:

```tsx
{/* Create from Plex confirmation */}
<AlertDialogAction
  onClick={() => createTarget && createMutation.mutate(createTarget.id)}
>
  {createMutation.isPending ? "Creating…" : "Create Folders"}
</AlertDialogAction>

{/* Delete empty folders confirmation */}
<AlertDialogAction
  onClick={() => cleanTarget && cleanMutation.mutate(cleanTarget.id)}
  variant="destructive"
>
  {cleanMutation.isPending ? "Deleting…" : "Delete Empty Folders"}
</AlertDialogAction>

{/* Delete confirmation */}
<AlertDialogAction
  onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
  variant="destructive"
>
  {deleteMutation.isPending ? "Deleting…" : "Delete"}
</AlertDialogAction>
```

Also update the `AssetFolderDialog` `onFolderAdded` callback — replace `createMutation.mutate(folder.id)` (unchanged, just confirm it still compiles without the generic type parameter that was on `usePersistentMutation`).

- [ ] **Step 5: Delete `hooks/use-persistent-mutation.ts`**

```bash
rm hooks/use-persistent-mutation.ts
```

Confirm no remaining imports:

```bash
grep -r "use-persistent-mutation" /mnt/user/projects/git/posterama --include="*.ts" --include="*.tsx"
```

Expected: no output.

- [ ] **Step 6: Verify `npm run typecheck` and `npm run lint` pass**

- [ ] **Step 7: Commit**

```bash
git add components/poster-grid.tsx app/asset-folders/page.tsx
git rm hooks/use-persistent-mutation.ts
git commit -m "refactor: replace usePersistentMutation with useMutation in poster-grid and asset-folders; delete hook"
```

---

## Verification

1. **Immediate "Running…" on click**: Click "Run Now". Button should flip to "Running…" instantly (optimistic update) before the server responds.

2. **Progress bar appears**: While running, the progress bar should show within 500 ms of items being processed.

3. **Refresh mid-task**: Start a library sync, immediately refresh the browser. Within 2 s (one poll cycle), the button should show "Running…" and progress should appear — no localStorage required.

4. **Task completion**: After the task finishes, "Last run: Just now · Success" should appear and the button returns to "Run Now".

5. **Cancel still works**: Start a sync, click Cancel — the task stops and the button returns to "Run Now".

6. **No stale state**: Verify `localStorage` has no `posterama:pendingRunNow` key (DevTools → Application → Local Storage).

7. **CRUD mutations survive refresh cleanly**: Delete a poster title or folder, immediately refresh. No re-fire, no spinner stuck in loading state.

8. **No `usePersistentMutation` in codebase**: `grep -r "use-persistent-mutation" --include="*.ts" --include="*.tsx"` returns no output.

9. **Type check**: `npm run typecheck` — no errors.

10. **Lint**: `npm run lint` — no errors.
