# Scheduled Tasks Feature

## Context

Posterama currently has a "Scheduled sync: coming soon." placeholder in the Settings page. Users want to automate library sync and thumbnail cache clearing on a schedule, configured via the UI, running in-process inside the Next.js server.

**Goals:**
- In-process cron scheduler (no external services)
- Three initial tasks: Library Sync, Library Re-sync, Clear Thumbnail Cache
- Extensible task registry (adding a new task = one Map entry + one DB seed row)
- Configurable per-task via a Schedule dropdown: "Disabled" disables the task, presets or custom cron enable it
- Display: last run status + next scheduled run time
- New "Scheduled Tasks" page in the existing System sidebar section

---

## Architecture

```
instrumentation.ts
  └─ startScheduler()          ← server startup, once per process
       └─ lib/scheduler.ts
            ├─ task registry   ← Map<id, () => Promise<void>>
            ├─ reads DB        ← scheduled_tasks table
            └─ node-cron jobs  ← one per enabled task

API: GET /api/schedule              ← list tasks + computed nextRun
     PATCH /api/schedule/[id]       ← update enabled/cronExpr → reschedule
     POST  /api/schedule/[id]/run   ← run task immediately, returns updated row

UI:  app/schedule/page.tsx       ← task cards, TanStack Query
```

---

## Dependencies to install

```bash
npm install node-cron cron-parser
```

`node-cron` v4 and `cron-parser` v5 both ship their own TypeScript types — no `@types/*` packages needed.

---

## Task 0 — Extract `clearThumbnails()` to `lib/thumbnails.ts`

**Skills:** none

The cache-clearing logic currently lives inline in `app/api/maintenance/clear-cache/route.ts`. The scheduler needs to call it too. Extract it first to avoid duplicating filesystem code.

**New file:** `lib/thumbnails.ts`
```ts
// lib/thumbnails.ts — server-only
import { readdirSync, statSync, unlinkSync } from "fs"
import { join } from "path"
import { THUMBS_DIR } from "@/lib/constants"
import { logger } from "@/lib/logger"

export async function clearThumbnails(): Promise<{ deleted: number }> {
  let entries: string[]
  try {
    entries = readdirSync(THUMBS_DIR)
  } catch {
    logger.debug({ msg: "cache_clear_thumbs_dir_missing" })
    return { deleted: 0 }
  }

  let deleted = 0
  for (const entry of entries) {
    const fullPath = join(THUMBS_DIR, entry)
    try {
      if (statSync(fullPath).isFile()) {
        unlinkSync(fullPath)
        deleted++
      }
    } catch (err) {
      logger.warn({ msg: "cache_clear_file_skipped", file: entry, err: err instanceof Error ? err.message : String(err) })
    }
  }
  return { deleted }
}
```

**Update** `app/api/maintenance/clear-cache/route.ts` to import and call `clearThumbnails()` instead of containing the logic inline.

---

## Task 1 — DB schema + migration

**Skills:** drizzle-orm
**Load skills:** Read drizzle-orm skill in full before starting.

**Files:**
- `lib/schema.ts` — add `scheduledTasks` table
- Run `npx drizzle-kit generate` to create migration
- `lib/db.ts` — seed default tasks via `onConflictDoNothing` after migrations run

**Schema:**
```ts
export const scheduledTasks = sqliteTable("scheduled_tasks", {
  id: text("id").primaryKey(),               // "library-sync" | "library-resync" | "clear-thumbnails"
  label: text("label").notNull(),
  enabled: integer("enabled").notNull().default(0),
  cronExpr: text("cron_expr").notNull().default("0 3 * * *"),
  lastRunAt: integer("last_run_at"),
  lastRunStatus: text("last_run_status"),    // "success" | "error" | null
  lastRunError: text("last_run_error"),
})

export type ScheduledTask = typeof scheduledTasks.$inferSelect
```

**Seed rows** (inserted with `onConflictDoNothing` on app start in `lib/db.ts`):
```ts
{ id: "library-sync",       label: "Library Sync",           enabled: 0, cronExpr: "0 3 * * *" }
{ id: "library-resync",     label: "Library Re-sync",        enabled: 0, cronExpr: "0 3 * * 0" }
{ id: "clear-thumbnails",   label: "Clear Thumbnail Cache",  enabled: 0, cronExpr: "0 4 * * 0" }
```

- `library-sync` calls `syncAllFolders(false)` — skips already-matched dirs, runs daily by default.
- `library-resync` calls `syncAllFolders(true)` — re-matches all dirs including already-matched ones, runs weekly by default.

**Migration note:** Single `CREATE TABLE` statement — `drizzle-kit generate` handles it automatically.

---

## Task 2 — `lib/scheduler.ts`

**Skills:** cron-scheduling, drizzle-orm, application-logging
**Load skills:** Read cron-scheduling, drizzle-orm, and application-logging skills in full before starting.

Singleton in-process scheduler. HMR-safe by storing both the guard flag **and** the jobs Map on `global`.

**Why `global` for the jobs Map:** In dev, Next.js hot-reloads modules. A module-level `Map` is reset on each reload, meaning running cron jobs would silently stop. Storing the Map on `global` survives module reloads.

```ts
import { schedule, type ScheduledTask } from 'node-cron'
// node-cron v4: named exports; no default import needed.
// ScheduledTask is a named type export — no @types/node-cron required.

// Task registry — add new tasks here only
const TASK_HANDLERS: Record<string, () => Promise<void>> = {
  "library-sync":     async () => { await syncAllFolders(false) },
  "library-resync":   async () => { await syncAllFolders(true) },
  "clear-thumbnails": async () => { await clearThumbnails() },
}

// Both guard and jobs Map stored on global — survives HMR module reloads
const g = global as typeof globalThis & {
  _posteramaScheduler?: boolean
  _posteramaJobs?: Map<string, ScheduledTask>
}
if (!g._posteramaJobs) g._posteramaJobs = new Map()
const jobs = g._posteramaJobs  // module-level alias for convenience

export function startScheduler(): void { ... }
export function rescheduleTask(id: string): void { ... }
export async function runTask(id: string): Promise<void> { ... }
```

**startScheduler logic:**
1. If `g._posteramaScheduler` is set, log `{ msg: "scheduler_already_started" }` and return early
2. Set `g._posteramaScheduler = true`
3. Read all rows from `scheduled_tasks` DB table (synchronous — `better-sqlite3`)
4. For each enabled row: `scheduleJob(id, cronExpr)`
5. Log `{ msg: "scheduler_started", count: <number of scheduled jobs> }`

**scheduleJob(id, cronExpr):**
- If `jobs.has(id)`: call `jobs.get(id)!.stop()` then `jobs.delete(id)`
- `jobs.set(id, schedule(cronExpr, async () => { await runTask(id) }))` — using named `schedule` import from `node-cron`

**runTask(id):**
- Guard: if `!TASK_HANDLERS[id]` throw `new Error(\`Unknown task: ${id}\`)`
- Log `{ msg: "task_started", taskId: id }`
- Call `await TASK_HANDLERS[id]()`
- On success: update `last_run_at = Date.now()`, `last_run_status = 'success'`, `last_run_error = null`; log `{ msg: "task_completed", taskId: id }`
- On error: update `last_run_at = Date.now()`, `last_run_status = 'error'`, `last_run_error = err.message`; log `{ msg: "task_failed", taskId: id, err: err.message }`
- DB updates are synchronous (`better-sqlite3`) — use `db.update(scheduledTasks).set({...}).where(eq(scheduledTasks.id, id)).run()`

**rescheduleTask(id):** Cancel + delete existing job from `jobs` if present, re-read this task from DB (synchronous), call `scheduleJob(id, cronExpr)` if enabled.

---

## Task 3 — `instrumentation.ts` (Next.js server lifecycle)

**Skills:** nextjs-app-router-fundamentals
**Load skills:** Read skill in full.

Create at project root (next to `package.json`):

```ts
// instrumentation.ts
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startScheduler } = await import('./lib/scheduler')
    startScheduler()
  }
}
```

Next.js 15+ auto-detects `instrumentation.ts` — no config change needed.

---

## Task 4 — API routes

**Skills:** nextjs-app-router-fundamentals, drizzle-orm
**Load skills:** Read both skills in full before starting.

Both routes must start with `export const dynamic = "force-dynamic"` (matches all other API routes in the project).

**Response type** (used by both GET and PATCH):
```ts
type ScheduledTaskResponse = ScheduledTask & { nextRun: string | null }
```

### `GET /api/schedule`
- Returns all `scheduled_tasks` rows ordered by `id`
- Adds computed `nextRun: string | null` using `cron-parser` v5:
  ```ts
  import { CronExpressionParser } from 'cron-parser'
  // cron-parser v5: parseExpression() removed; use CronExpressionParser.parse()
  // Only compute when enabled
  const nextRun = task.enabled
    ? CronExpressionParser.parse(task.cronExpr).next().toDate().toISOString()
    : null
  ```
- Returns `ScheduledTaskResponse[]`

### `PATCH /api/schedule/[id]`
- `export const dynamic = "force-dynamic"`
- Body: `{ enabled?: boolean, cronExpr?: string }`
- Validate with zod (`patchScheduledTaskSchema` from `lib/validators.ts`)
- Return 404 if task id not found in DB
- Update only the provided fields (partial update)
- Call `rescheduleTask(id)` from `lib/scheduler.ts`
- Return updated row as `ScheduledTaskResponse`

### `POST /api/schedule/[id]/run`
- `export const dynamic = "force-dynamic"`
- No request body
- Return 404 if the task row doesn't exist in DB (same pattern as PATCH)
- `await runTask(id)` — `runTask` throws `Error("Unknown task: ${id}")` if handler missing; catch that as 404
- After `runTask` completes, the DB row is already updated — re-read it and return 200 with `ScheduledTaskResponse` (same shape as PATCH response); no extra client refetch needed
- Return 500 with `{ error }` on other errors

**Add to `lib/validators.ts`:**
```ts
export const patchScheduledTaskSchema = z.object({
  enabled: z.boolean().optional(),
  cronExpr: z.string().min(1).optional(),
})
export type PatchScheduledTaskInput = z.infer<typeof patchScheduledTaskSchema>
```

---

## Task 5 — Scheduled Tasks page

**Skills:** shadcn, tanstack-query
**Load skills:** Read both skills in full before starting.

**File:** `app/schedule/page.tsx` — `"use client"`

**Data:** Use `queryOptions` helper (TanStack Query best practice for type-safe reusable configs):
```ts
import { queryOptions } from '@tanstack/react-query'

export const scheduledTasksQueryOptions = queryOptions({
  queryKey: ['scheduled-tasks'],
  queryFn: async (): Promise<ScheduledTaskResponse[]> => {
    const res = await fetch('/api/schedule')
    if (!res.ok) throw new Error('Failed to fetch scheduled tasks')
    return res.json()
  },
  staleTime: 10_000, // tasks change infrequently; avoid unnecessary refetches
})
```

Two mutations per card:
- **Schedule mutation** — plain `useMutation` for PATCH (non-destructive, no refresh persistence needed) — on success invalidate `['scheduled-tasks']`
- **Run Now mutation** — **`usePersistentMutation`** for all three tasks. All scheduled task runs are long-running operations; the user must see the spinner survive a browser refresh (CLAUDE.md rule #8). One shared instance covers all three task ids:

```ts
const { mutate: runNow, isPendingFor } = usePersistentMutation({
  storageKey: "posterama:pendingRunNow",
  mutationFn: (id: string) =>
    fetch(`/api/schedule/${id}/run`, { method: "POST" }).then(r => {
      if (!r.ok) throw new Error("Failed")
      return r.json() as Promise<ScheduledTaskResponse>
    }),
  onSuccess: (data, id) => {
    queryClient.setQueryData(
      ['scheduled-tasks'],
      (old: ScheduledTaskResponse[]) => old.map(t => t.id === id ? data : t)
    )
    toast.success("Task completed")
  },
  onError: (id) => toast.error(`Failed to run task`),
})

// Per-card: disabled={isPendingFor(task.id)}  onClick={() => runNow(task.id)}
```

---

### Install spinner first

```bash
npx shadcn@latest add spinner
```

`spinner` is not pre-installed. It's a thin wrapper (`Loader2Icon` + `animate-spin`) — install it before writing Task 5 code.

### Imports

```tsx
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle,
} from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select, SelectContent, SelectGroup, SelectItem,
  SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { usePersistentMutation } from "@/hooks/use-persistent-mutation"
import { toast } from "sonner"
import { Play, RefreshCw, RotateCcw, Trash2 } from "lucide-react"
```

---

### Page shell — matches settings page exactly

```tsx
<div className="flex flex-1 flex-col min-h-svh">
  <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
    <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
    <Separator orientation="vertical" className="h-4" />
    <h1 className="text-sm font-medium">Scheduled Tasks</h1>
  </header>
  <main id="main-content" className="flex-1 p-6">
    <div className="flex flex-col gap-6 max-w-2xl">
      {/* task cards or skeletons */}
    </div>
  </main>
</div>
```

---

### Loading state — Skeleton cards

While `isLoading`, render two `Skeleton` placeholders that match the card height:

```tsx
<Skeleton className="h-40 w-full" />
<Skeleton className="h-40 w-full" />
<Skeleton className="h-40 w-full" />
```

---

### Per-task card structure

Icon per task — same icons as the Settings page sections for consistency:

| Task id | Icon | Source |
|---|---|---|
| `library-sync` | `RefreshCw` | Same as Settings "Library Sync" card |
| `library-resync` | `RotateCcw` | Distinct from RefreshCw — implies "redo all" |
| `clear-thumbnails` | `Trash2` | Same as Settings "Maintenance" card |

**Card descriptions** are hardcoded UI constants (not in DB — `label` from DB is the card title):

```ts
const TASK_META: Record<string, { description: string; icon: React.ElementType }> = {
  "library-sync":     { description: "Match unmatched poster directories to TMDB metadata.", icon: RefreshCw },
  "library-resync":   { description: "Re-match all directories, including already-matched ones.", icon: RotateCcw },
  "clear-thumbnails": { description: "Delete all cached WebP thumbnails.", icon: Trash2 },
}
```

**Card layout:**

```tsx
<Card>
  <CardHeader className="flex flex-row items-start justify-between gap-4">
    <div className="flex flex-col gap-1.5">
      <CardTitle className="flex items-center gap-2">
        <Icon className="size-4" aria-hidden="true" />
        {task.label}
      </CardTitle>
      <CardDescription>{TASK_META[task.id].description}</CardDescription>
    </div>
    {/* Run Now button — right side of header */}
    {/* shadcn rule: Button has no isPending prop — compose with Spinner + data-icon + disabled */}
    {/* usePersistentMutation: spinner survives browser refresh; user always sees in-progress state */}
    <Button variant="outline" size="sm" disabled={isPendingFor(task.id)} onClick={() => runNow(task.id)}>
      {isPendingFor(task.id)
        ? <><Spinner data-icon="inline-start" />Running…</>
        : <><Play data-icon="inline-start" />Run Now</>}
    </Button>
  </CardHeader>

  <CardContent className="flex flex-col gap-4">
    {/* Schedule row */}
    <div className="flex flex-col gap-1.5">
      <p className="text-xs font-medium">Schedule</p>
      <Select value={selectValue} onValueChange={handleScheduleChange} disabled={scheduleMutation.isPending}>
        <SelectTrigger size="sm" className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="disabled">Disabled</SelectItem>
            <SelectItem value="0 */6 * * *">Every 6 hours</SelectItem>
            <SelectItem value="0 */12 * * *">Every 12 hours</SelectItem>
            <SelectItem value="0 3 * * *">Daily at 3 AM</SelectItem>
            <SelectItem value="0 3 * * 0">Weekly (Sun 3 AM)</SelectItem>
            <SelectItem value="custom">Custom</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
      {/* Custom cron input — only shown when selectValue === "custom" */}
      {selectValue === "custom" && (
        <Input
          className="font-mono text-xs w-48"
          defaultValue={task.cronExpr}
          disabled={scheduleMutation.isPending}
          onBlur={(e) => handleCustomCronBlur(e.target.value)}
          placeholder="* * * * *"
        />
      )}
    </div>

    {/* Status rows */}
    <div className="flex flex-col gap-1 text-xs text-muted-foreground">
      <div className="flex items-center gap-2">
        <span>Last run:</span>
        {task.lastRunAt === null
          ? <span>Never</span>
          : <>
              <span>{relativeTime(task.lastRunAt)}</span>
              {task.lastRunStatus === "success"
                ? <Badge variant="outline">success</Badge>
                : <Badge variant="destructive">error</Badge>}
            </>}
      </div>
      <div className="flex items-center gap-2">
        <span>Next run:</span>
        <span>{task.nextRun ? formatDate(task.nextRun) : "—"}</span>
      </div>
    </div>
  </CardContent>
</Card>
```

---

### Styling notes — consistency rules

- **`max-w-2xl` + `flex flex-col gap-6`** — same as Settings page content container
- **`text-xs font-medium`** for the "Schedule" label — matches `IntegrationSection` sub-labels in Settings
- **`text-xs text-muted-foreground`** for Last/Next run text — matches all secondary text in Settings
- **`Badge variant="outline"`** for success status; **`Badge variant="destructive"`** for error status — `Badge` has no `success` variant (only `Button` does)
- **`size="sm"`** on both `Button` (Run Now) and `SelectTrigger` — consistent with all action buttons in Settings (`variant="outline" size="sm"`)
- **No `space-x-*`/`space-y-*`** — use `gap-*` throughout (shadcn rule)
- **No raw `<hr>` or `border-t` divs** — use `Separator` if dividing sections within a card
- **`font-mono text-xs`** on the custom cron `Input` — monospace makes cron expressions readable
- **`w-48`** on `SelectTrigger` and custom cron `Input` — fixed width so they don't expand to full card width
- No manual `dark:` overrides — use semantic tokens only

---

### Behaviour summary

- Schedule dropdown change → PATCH immediately; `disabled={scheduleMutation.isPending}` on Select
- Custom cron blur → PATCH; `disabled={scheduleMutation.isPending}` on Input
- `toast.error(...)` (sonner) on any PATCH failure
- Run Now click → POST; `disabled={runMutation.isPending}` on Button; on success `queryClient.setQueryData` with returned row + `toast.success("Task completed")`
- Display relative times with `Intl.RelativeTimeFormat` (no extra dep)

---

## Task 6 — Sidebar update

**Skills:** shadcn
**Load skills:** Read skill in full.

**File:** `components/app-sidebar.tsx`

Add `Clock` to lucide-react imports.

In the System `SidebarGroup`, insert **above** the Settings `SidebarMenuItem`:

```tsx
<SidebarMenuItem>
  <SidebarMenuButton
    asChild
    isActive={pathname === "/schedule"}
    tooltip="Scheduled Tasks"
  >
    <Link href="/schedule">
      <Clock aria-hidden="true" />
      <span>Scheduled Tasks</span>
    </Link>
  </SidebarMenuButton>
</SidebarMenuItem>
```

---

## Task 7 — Settings page cleanup

**Skills:** shadcn
**Load skills:** Read skill in full.

**File:** `app/settings/page.tsx`

Remove the "Scheduled sync: coming soon." placeholder. Replace with:

```tsx
<p className="text-sm text-muted-foreground">
  Configure automatic sync schedules on the{" "}
  <Link href="/schedule" className="underline">Scheduled Tasks</Link> page.
</p>
```

---

## Shared constant — `lib/schedule-presets.ts`

Single source of truth for label → cron mapping, imported by the UI. "Disabled" is handled separately
in the UI (sends `{ enabled: false }`) and is not part of this array.

```ts
export const SCHEDULE_PRESETS = [
  { label: "Every 6 hours",     value: "0 */6 * * *" },
  { label: "Every 12 hours",    value: "0 */12 * * *" },
  { label: "Daily at 3 AM",     value: "0 3 * * *" },
  { label: "Weekly (Sun 3 AM)", value: "0 3 * * 0" },
] as const

export type SchedulePreset = typeof SCHEDULE_PRESETS[number]
```

The UI dropdown renders: `["Disabled", ...SCHEDULE_PRESETS, "Custom"]`.

---

## Verification

1. Settings → "Clear Thumbnail Cache" button still works (now delegates to `lib/thumbnails.ts`).
2. `npm run dev` → no startup errors; scheduler logs `scheduler_started` once.
3. `/schedule` renders three task cards: Library Sync, Library Re-sync, Clear Thumbnail Cache.
4. Change schedule dropdown from "Disabled" to a preset → PATCH succeeds, next run appears; Select is disabled during pending.
5. Select "Custom" → Input appears pre-populated; blur → PATCH fires.
6. Click "Run Now" → button shows "Running…", task executes, `lastRunAt` and `lastRunStatus` update on card, toast appears.
7. Set cron to `* * * * *`, wait 1 min → `task_started`/`task_completed` logged; `last_run_at` updates in DB; page reflects new status after invalidation.
8. Change cron expression → old job cancelled, new one starts.
9. In dev, save a file → scheduler logs `scheduler_already_started` (HMR-safe); no duplicate jobs.
10. `npm run typecheck` and `npm run lint` — both pass.
