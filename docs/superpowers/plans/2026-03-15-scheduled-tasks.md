# Scheduled Tasks Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an in-process cron scheduler with a UI page where users can configure and manually trigger three tasks: Library Sync, Library Re-sync, and Clear Thumbnail Cache.

**Architecture:** A singleton scheduler (`lib/scheduler.ts`) initialises once via Next.js `instrumentation.ts` on server startup, reads enabled tasks from a new `scheduled_tasks` SQLite table, and registers `node-cron` jobs stored on `global` for HMR safety. Three API routes (GET list, PATCH config, POST run) serve a client page (`app/schedule/page.tsx`) that uses TanStack Query with `usePersistentMutation` for Run Now buttons so spinner state survives browser refreshes.

**Tech Stack:** Next.js 16 App Router, TypeScript (strict), Drizzle ORM + better-sqlite3, node-cron v4, cron-parser v5, TanStack Query v5, shadcn/ui (radix-lyra), lucide-react, sonner, pino

---

## File Structure

**New files:**
| File | Responsibility |
|------|----------------|
| `lib/thumbnails.ts` | `clearThumbnails()` — filesystem clear logic extracted from API route |
| `lib/schedule-presets.ts` | `SCHEDULE_PRESETS` constant — single source of truth for label→cron mapping |
| `lib/scheduler.ts` | Singleton in-process cron scheduler — task registry, `startScheduler`, `rescheduleTask`, `runTask` |
| `instrumentation.ts` | Next.js server lifecycle hook — calls `startScheduler()` once on startup |
| `app/api/schedule/route.ts` | `GET /api/schedule` — list all tasks with computed `nextRun` |
| `app/api/schedule/[id]/route.ts` | `PATCH /api/schedule/[id]` — update enabled/cronExpr, reschedule |
| `app/api/schedule/[id]/run/route.ts` | `POST /api/schedule/[id]/run` — run task immediately, return updated row |
| `app/schedule/page.tsx` | Scheduled Tasks UI page — three task cards with schedule select and Run Now |

**Modified files:**
| File | Change |
|------|--------|
| `lib/schema.ts` | Add `scheduledTasks` table definition + `ScheduledTask` type |
| `lib/db.ts` | Seed three default task rows with `onConflictDoNothing` after migrations |
| `lib/validators.ts` | Add `patchScheduledTaskSchema` + `PatchScheduledTaskInput` |
| `app/api/maintenance/clear-cache/route.ts` | Replace inline logic with `clearThumbnails()` from `lib/thumbnails.ts` |
| `components/app-sidebar.tsx` | Add Scheduled Tasks `SidebarMenuItem` above Settings in the System group |
| `app/settings/page.tsx` | Replace "Scheduled sync: coming soon." with link to `/schedule` |

**Generated (do not hand-edit):**
| File | How |
|------|-----|
| `drizzle/migrations/XXXX_scheduled_tasks.sql` | `npx drizzle-kit generate` |

---

## Chunk 1: Foundation

### Task 0: Extract `clearThumbnails` to `lib/thumbnails.ts`

**Skills:** `none`

**Files:**
- Create: `lib/thumbnails.ts`
- Modify: `app/api/maintenance/clear-cache/route.ts`

- [ ] **Step 1: Create `lib/thumbnails.ts`**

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
      logger.warn({
        msg: "cache_clear_file_skipped",
        file: entry,
        err: err instanceof Error ? err.message : String(err),
      })
    }
  }
  return { deleted }
}
```

- [ ] **Step 2: Update `app/api/maintenance/clear-cache/route.ts`**

Replace the inline filesystem logic with an import. The final file must be:

```ts
export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { clearThumbnails } from "@/lib/thumbnails"
import { logger } from "@/lib/logger"

export async function POST() {
  try {
    const result = await clearThumbnails()
    return NextResponse.json(result)
  } catch (err) {
    logger.error({ msg: "cache_clear_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to clear cache" }, { status: 500 })
  }
}
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 4: Verify Settings page still works**

Start dev server (`npm run dev`), navigate to Settings → click "Clear Thumbnail Cache" → confirm it still works. Check server logs for `cache_clear_thumbs_dir_missing` or deletion count.

- [ ] **Step 5: Commit**

```bash
git add lib/thumbnails.ts app/api/maintenance/clear-cache/route.ts
git commit -m "refactor: extract clearThumbnails to lib/thumbnails.ts"
```

---

### Task 1: Install dependencies

**Skills:** `none`

**Files:** `package.json`, `package-lock.json`

- [ ] **Step 1: Install runtime packages**

```bash
npm install node-cron cron-parser
```

Both ship their own TypeScript types — no `@types/*` needed.
- `node-cron` v4: named exports (`schedule`, `ScheduledTask`).
- `cron-parser` v5: use `CronExpressionParser.parse()` — `parseExpression` was removed in v5.

- [ ] **Step 2: Verify types resolve**

```bash
npm run typecheck
```

Expected: no errors (no new source files yet — just confirming the install didn't break anything).

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: add node-cron and cron-parser"
```

---

### Task 2: DB schema, migration, and seed

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/schema.ts`
- Modify: `lib/db.ts`
- Generated: `drizzle/migrations/XXXX_scheduled_tasks.sql`

- [ ] **Step 1: Load skills** — Read the `drizzle-orm` skill in full before proceeding.

- [ ] **Step 2: Add `scheduledTasks` table to `lib/schema.ts`**

Add after the `posterMatches` table definition:

```ts
export const scheduledTasks = sqliteTable("scheduled_tasks", {
  id: text("id").primaryKey(),            // "library-sync" | "library-resync" | "clear-thumbnails"
  label: text("label").notNull(),
  enabled: integer("enabled").notNull().default(0),
  cronExpr: text("cron_expr").notNull().default("0 3 * * *"),
  lastRunAt: integer("last_run_at"),
  lastRunStatus: text("last_run_status"), // "success" | "error" | null
  lastRunError: text("last_run_error"),
})

export type ScheduledTask = typeof scheduledTasks.$inferSelect
```

- [ ] **Step 3: Generate migration**

```bash
npx drizzle-kit generate
```

Expected: a new file appears in `drizzle/migrations/` containing a `CREATE TABLE "scheduled_tasks"` statement. Confirm its contents look correct before proceeding.

- [ ] **Step 4: Seed default rows in `lib/db.ts`**

After the `migrate(db, ...)` call, add:

```ts
import { scheduledTasks } from "./schema"

// Seed default scheduled tasks (skips if already present)
db.insert(scheduledTasks)
  .values([
    { id: "library-sync",     label: "Library Sync",          enabled: 0, cronExpr: "0 3 * * *" },
    { id: "library-resync",   label: "Library Re-sync",       enabled: 0, cronExpr: "0 3 * * 0" },
    { id: "clear-thumbnails", label: "Clear Thumbnail Cache", enabled: 0, cronExpr: "0 4 * * 0" },
  ])
  .onConflictDoNothing()
  .run()
```

- [ ] **Step 5: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 6: Verify migration runs**

```bash
npm run dev
```

Check server logs — migration should apply without errors. Optionally inspect the DB:

```bash
sqlite3 /config/posterama.db ".schema scheduled_tasks"
```

Expected output:
```
CREATE TABLE `scheduled_tasks` (`id` text PRIMARY KEY NOT NULL, `label` text NOT NULL, `enabled` integer DEFAULT 0 NOT NULL, `cron_expr` text DEFAULT '0 3 * * *' NOT NULL, `last_run_at` integer, `last_run_status` text, `last_run_error` text);
```

- [ ] **Step 7: Commit**

```bash
git add lib/schema.ts lib/db.ts drizzle/
git commit -m "feat: add scheduled_tasks table and seed default rows"
```

---

### Task 3: `lib/schedule-presets.ts`

**Skills:** `none`

**Files:**
- Create: `lib/schedule-presets.ts`

- [ ] **Step 1: Create the file**

```ts
// lib/schedule-presets.ts
// Single source of truth for label→cron mapping.
// "Disabled" is handled separately in the UI (sends { enabled: false }) and is NOT in this array.
// The UI dropdown renders: ["Disabled", ...SCHEDULE_PRESETS, "Custom"]

export const SCHEDULE_PRESETS = [
  { label: "Every 6 hours",     value: "0 */6 * * *"  },
  { label: "Every 12 hours",    value: "0 */12 * * *" },
  { label: "Daily at 3 AM",     value: "0 3 * * *"    },
  { label: "Weekly (Sun 3 AM)", value: "0 3 * * 0"    },
] as const

export type SchedulePreset = typeof SCHEDULE_PRESETS[number]
```

- [ ] **Step 2: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add lib/schedule-presets.ts
git commit -m "feat: add SCHEDULE_PRESETS shared constant"
```

---

### Task 4: `lib/scheduler.ts`

**Skills:** `cron-scheduling`, `drizzle-orm`, `application-logging`

**Files:**
- Create: `lib/scheduler.ts`

- [ ] **Step 1: Load skills** — Read the `cron-scheduling`, `drizzle-orm`, and `application-logging` skills in full before proceeding.

- [ ] **Step 2: Create `lib/scheduler.ts`**

```ts
// lib/scheduler.ts — server-only singleton scheduler
import { schedule, type ScheduledTask } from "node-cron"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { scheduledTasks } from "@/lib/schema"
import { syncAllFolders } from "@/lib/sync"
import { clearThumbnails } from "@/lib/thumbnails"
import { logger } from "@/lib/logger"

// Task registry — add new tasks here only
const TASK_HANDLERS: Record<string, () => Promise<void>> = {
  "library-sync":     async () => { await syncAllFolders(false) },
  "library-resync":   async () => { await syncAllFolders(true) },
  "clear-thumbnails": async () => { await clearThumbnails() },
}

// Store both guard flag and jobs Map on global so they survive HMR module reloads.
// A module-level Map would reset on each hot reload while the guard flag persists,
// causing cron jobs to silently stop firing.
const g = global as typeof globalThis & {
  _posteramaScheduler?: boolean
  _posteramaJobs?: Map<string, ScheduledTask>
}
if (!g._posteramaJobs) g._posteramaJobs = new Map()
const jobs = g._posteramaJobs

function scheduleJob(id: string, cronExpr: string): void {
  if (jobs.has(id)) {
    jobs.get(id)!.stop()
    jobs.delete(id)
  }
  jobs.set(id, schedule(cronExpr, async () => { await runTask(id) }))
}

export async function runTask(id: string): Promise<void> {
  const handler = TASK_HANDLERS[id]
  if (!handler) throw new Error(`Unknown task: ${id}`)

  logger.info({ msg: "task_started", taskId: id })
  try {
    await handler()
    db.update(scheduledTasks)
      .set({ lastRunAt: Date.now(), lastRunStatus: "success", lastRunError: null })
      .where(eq(scheduledTasks.id, id))
      .run()
    logger.info({ msg: "task_completed", taskId: id })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    db.update(scheduledTasks)
      .set({ lastRunAt: Date.now(), lastRunStatus: "error", lastRunError: message })
      .where(eq(scheduledTasks.id, id))
      .run()
    logger.error({ msg: "task_failed", taskId: id, err: message })
  }
}

export function startScheduler(): void {
  if (g._posteramaScheduler) {
    logger.debug({ msg: "scheduler_already_started" })
    return
  }
  g._posteramaScheduler = true

  const rows = db.select().from(scheduledTasks).all()
  let count = 0
  for (const row of rows) {
    if (row.enabled) {
      scheduleJob(row.id, row.cronExpr)
      count++
    }
  }
  logger.info({ msg: "scheduler_started", count })
}

export function rescheduleTask(id: string): void {
  if (jobs.has(id)) {
    jobs.get(id)!.stop()
    jobs.delete(id)
  }
  const row = db.select().from(scheduledTasks).where(eq(scheduledTasks.id, id)).get()
  if (row?.enabled) {
    scheduleJob(row.id, row.cronExpr)
  }
}
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add lib/scheduler.ts
git commit -m "feat: add in-process cron scheduler"
```

---

### Task 5: `instrumentation.ts`

**Skills:** `nextjs-app-router-fundamentals`

**Files:**
- Create: `instrumentation.ts` (project root, next to `package.json`)

- [ ] **Step 1: Load skills** — Read the `nextjs-app-router-fundamentals` skill in full before proceeding.

- [ ] **Step 2: Create `instrumentation.ts`**

```ts
// instrumentation.ts
// Next.js 15+ auto-detects this file — no config change needed.
// Guard against non-Node runtimes (Edge, etc.).
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScheduler } = await import("./lib/scheduler")
    startScheduler()
  }
}
```

- [ ] **Step 3: Verify scheduler starts**

```bash
npm run dev
```

Check server logs for:
```
{"msg":"scheduler_started","count":0}
```

Save a file to trigger HMR. Confirm the next log line is:
```
{"msg":"scheduler_already_started"}
```

and **not** a second `scheduler_started`. Zero duplicate jobs.

- [ ] **Step 4: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add instrumentation.ts
git commit -m "feat: start scheduler via instrumentation.ts on server startup"
```

---

## Chunk 2: API Routes, UI, and Integration

### Task 6: Validators + amend `lib/schedule-presets.ts`

**Skills:** `none`

**Files:**
- Modify: `lib/validators.ts`
- Modify: `lib/schedule-presets.ts`

- [ ] **Step 1: Add `patchScheduledTaskSchema` to `lib/validators.ts`**

Append after the `matchPosterSchema` block:

```ts
export const patchScheduledTaskSchema = z.object({
  enabled: z.boolean().optional(),
  cronExpr: z.string().min(1).optional(),
})

export type PatchScheduledTaskInput = z.infer<typeof patchScheduledTaskSchema>
```

- [ ] **Step 2: Add `computeNextRun` to `lib/schedule-presets.ts`**

The three API routes all need to compute `nextRun`. Append to `lib/schedule-presets.ts` so the helper is colocated with the cron constants:

```ts
import { CronExpressionParser } from "cron-parser"

export function computeNextRun(enabled: number, cronExpr: string): string | null {
  if (!enabled) return null
  try {
    return CronExpressionParser.parse(cronExpr).next().toDate().toISOString()
  } catch {
    return null
  }
}
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add lib/validators.ts lib/schedule-presets.ts
git commit -m "feat: add patchScheduledTaskSchema and computeNextRun helper"
```

---

### Task 7: API routes

**Skills:** `nextjs-app-router-fundamentals`, `drizzle-orm`, `application-logging`

**Files:**
- Create: `app/api/schedule/route.ts`
- Create: `app/api/schedule/[id]/route.ts`
- Create: `app/api/schedule/[id]/run/route.ts`

- [ ] **Step 1: Load skills** — Read the `nextjs-app-router-fundamentals`, `drizzle-orm`, and `application-logging` skills in full before proceeding.

- [ ] **Step 2: Create `app/api/schedule/route.ts`** (GET — list all tasks with `nextRun`)

```ts
export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { scheduledTasks } from "@/lib/schema"
import { computeNextRun } from "@/lib/schedule-presets"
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
}

export async function GET() {
  try {
    const rows = db.select().from(scheduledTasks).all()
    const result: ScheduledTaskResponse[] = rows.map((row) => ({
      ...row,
      nextRun: computeNextRun(row.enabled, row.cronExpr),
    }))
    return NextResponse.json(result)
  } catch (err) {
    logger.error({ msg: "schedule_get_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
```

- [ ] **Step 3: Create `app/api/schedule/[id]/route.ts`** (PATCH — update enabled/cronExpr, reschedule)

```ts
export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { scheduledTasks } from "@/lib/schema"
import { patchScheduledTaskSchema } from "@/lib/validators"
import { rescheduleTask } from "@/lib/scheduler"
import { computeNextRun } from "@/lib/schedule-presets"
import { logger } from "@/lib/logger"
import type { ScheduledTaskResponse } from "@/app/api/schedule/route"

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const body: unknown = await request.json()
    const parsed = patchScheduledTaskSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }

    const update: Record<string, unknown> = {}
    if (parsed.data.enabled !== undefined) update.enabled = parsed.data.enabled ? 1 : 0
    if (parsed.data.cronExpr !== undefined) update.cronExpr = parsed.data.cronExpr

    db.update(scheduledTasks).set(update).where(eq(scheduledTasks.id, id)).run()
    rescheduleTask(id)

    const row = db.select().from(scheduledTasks).where(eq(scheduledTasks.id, id)).get()
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const result: ScheduledTaskResponse = {
      ...row,
      nextRun: computeNextRun(row.enabled, row.cronExpr),
    }
    logger.info({ msg: "schedule_updated", taskId: id, enabled: row.enabled, cronExpr: row.cronExpr })
    return NextResponse.json(result)
  } catch (err) {
    logger.error({ msg: "schedule_patch_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
```

- [ ] **Step 4: Create `app/api/schedule/[id]/run/route.ts`** (POST — run task immediately, return updated row)

```ts
export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { scheduledTasks } from "@/lib/schema"
import { runTask } from "@/lib/scheduler"
import { computeNextRun } from "@/lib/schedule-presets"
import { logger } from "@/lib/logger"
import type { ScheduledTaskResponse } from "@/app/api/schedule/route"

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params

    const existing = db.select().from(scheduledTasks).where(eq(scheduledTasks.id, id)).get()
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 })

    // runTask awaits the handler and writes DB before returning
    await runTask(id)

    const row = db.select().from(scheduledTasks).where(eq(scheduledTasks.id, id)).get()!
    const result: ScheduledTaskResponse = {
      ...row,
      nextRun: computeNextRun(row.enabled, row.cronExpr),
    }
    return NextResponse.json(result)
  } catch (err) {
    logger.error({ msg: "schedule_run_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
```

- [ ] **Step 5: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 6: Smoke-test the routes**

```bash
npm run dev
```

In another terminal:

```bash
# List tasks
curl http://localhost:3000/api/schedule | jq

# Enable library-sync with daily schedule
curl -X PATCH http://localhost:3000/api/schedule/library-sync \
  -H "Content-Type: application/json" \
  -d '{"enabled":true,"cronExpr":"0 3 * * *"}' | jq

# Run library-sync immediately
curl -X POST http://localhost:3000/api/schedule/library-sync/run | jq
```

Expected: all three return valid JSON with no 500 errors.

- [ ] **Step 7: Commit**

```bash
git add app/api/schedule/
git commit -m "feat: add schedule API routes (GET list, PATCH config, POST run)"
```

---

### Task 8: Scheduled Tasks UI page

**Skills:** `shadcn`, `tanstack-query`, `nextjs-app-router-fundamentals`

**Files:**
- Create: `app/schedule/page.tsx`

- [ ] **Step 1: Load skills** — Read the `shadcn`, `tanstack-query`, and `nextjs-app-router-fundamentals` skills in full before proceeding.

- [ ] **Step 2: Install Spinner component**

The `spinner` component is not yet in the project. Install it:

```bash
npx shadcn@latest add spinner
```

Confirm it appears at `components/ui/spinner.tsx`.

- [ ] **Step 3: Create `app/schedule/page.tsx`**

```tsx
"use client"

import * as React from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Play, RefreshCw, RotateCcw, Trash2, Clock } from "lucide-react"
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
import { usePersistentMutation } from "@/hooks/use-persistent-mutation"
import { SCHEDULE_PRESETS } from "@/lib/schedule-presets"
import type { ScheduledTaskResponse } from "@/app/api/schedule/route"

// ---------- metadata ----------

const TASK_META: Record<string, { icon: React.ElementType; description: string }> = {
  "library-sync": {
    icon: RefreshCw,
    description: "Scan all asset folders and match unmatched poster directories to TMDB.",
  },
  "library-resync": {
    icon: RotateCcw,
    description: "Re-sync all poster directories, including already-matched titles. Slower than a standard sync.",
  },
  "clear-thumbnails": {
    icon: Trash2,
    description: "Delete all cached WebP thumbnails. They will be regenerated automatically on next view.",
  },
}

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

// ---------- TaskCard ----------

type TaskCardProps = {
  task: ScheduledTaskResponse
  isRunning: boolean
  onRun: (id: string) => void
  onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string }) => void
}

function TaskCard({ task, isRunning, onRun, onPatch }: TaskCardProps) {
  const meta = TASK_META[task.id]
  const Icon = meta?.icon ?? Clock

  // Local select state — stays "custom" while user types, even before PATCH succeeds
  const [localSelectValue, setLocalSelectValue] = React.useState(() => getSelectValue(task))
  const [customCron, setCustomCron] = React.useState(task.cronExpr)

  // Sync local state when server data changes (e.g. after a PATCH)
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
      // Preset selected
      onPatch(task.id, { enabled: true, cronExpr: value })
    }
    // "custom" — wait for Input blur before patching
  }

  function handleCustomBlur() {
    if (customCron.trim()) {
      onPatch(task.id, { enabled: true, cronExpr: customCron.trim() })
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className="size-4" aria-hidden="true" />
          {task.label}
        </CardTitle>
        <CardDescription>{meta?.description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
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

        {/* Last / next run */}
        <div className="flex flex-col gap-1">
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
            <p className="text-xs text-destructive truncate">{task.lastRunError}</p>
          )}
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Next run:</span>
            <span className="text-xs">{formatNextRun(task.nextRun)}</span>
          </div>
        </div>

        {/* Run Now */}
        <div>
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
        </div>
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
            tasks.map((task) => (
              <TaskCard
                key={task.id}
                task={task}
                isRunning={isPendingFor(task.id)}
                onRun={runNow}
                onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
              />
            ))
          )}
        </div>
      </main>
    </div>
  )
}
```

- [ ] **Step 4: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 5: Verify page renders**

```bash
npm run dev
```

Navigate to `http://localhost:5174/schedule`. Confirm:
- Three task cards render (Library Sync, Library Re-sync, Clear Thumbnail Cache)
- Each shows schedule dropdown defaulting to "Disabled"
- Last run shows "Never", Next run shows "—"

- [ ] **Step 6: Commit**

```bash
git add app/schedule/ components/ui/spinner.tsx
git commit -m "feat: add Scheduled Tasks page"
```

---

### Task 9: Sidebar + Settings cleanup

**Skills:** `shadcn`

**Files:**
- Modify: `components/app-sidebar.tsx`
- Modify: `app/settings/page.tsx`

- [ ] **Step 1: Load skills** — Read the `shadcn` skill in full before proceeding.

- [ ] **Step 2: Add Scheduled Tasks to sidebar**

In `components/app-sidebar.tsx`:

1. Add `Clock` to the lucide-react import:
```ts
import { FolderOpen, Settings, Sun, Moon, Film, Tv, LayoutDashboard, Clock } from "lucide-react"
```

2. In the System `SidebarGroup`, insert a new `SidebarMenuItem` **above** the Settings item:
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

- [ ] **Step 3: Update Settings page**

In `app/settings/page.tsx`, replace the "Scheduled sync: coming soon." line (line 469) with a link to the schedule page:

```tsx
// `Link` is already imported from "next/link" in settings/page.tsx — no new import needed.
// Inside Library Sync CardContent, replace:
// <p className="text-xs text-muted-foreground">Scheduled sync: coming soon.</p>
// with:
<p className="text-xs text-muted-foreground">
  Configure automatic sync on the{" "}
  <Link href="/schedule" className="underline">Scheduled Tasks</Link> page.
</p>
```

- [ ] **Step 4: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 5: Verify**

Navigate to Settings — confirm the "Scheduled Tasks" link is present and navigates to `/schedule`.
Navigate the sidebar — confirm "Scheduled Tasks" appears above Settings in the System group, active when on `/schedule`.

- [ ] **Step 6: Commit**

```bash
git add components/app-sidebar.tsx app/settings/page.tsx
git commit -m "feat: add Scheduled Tasks sidebar link and update Settings page"
```

---

## Verification

Run through each of these checks after completing all tasks:

1. **Typecheck passes:**
   ```bash
   npm run typecheck
   ```
   Expected: zero errors.

2. **Lint passes:**
   ```bash
   npm run lint
   ```
   Expected: zero errors.

3. **Scheduler starts once:**
   ```bash
   npm run dev
   ```
   Check server logs — confirm `{"msg":"scheduler_started","count":0}` appears. Save any file to trigger HMR; confirm next log line is `{"msg":"scheduler_already_started"}` and not a second `scheduler_started`.

4. **Schedule page renders:**
   Navigate to `/schedule` — three task cards visible. Sidebar shows "Scheduled Tasks" above Settings.

5. **Enable a task:**
   Select "Daily at 3 AM" from the Library Sync dropdown. Network tab should show a successful `PATCH /api/schedule/library-sync` with body `{"enabled":true,"cronExpr":"0 3 * * *"}`. The "Next run" field should update to show tomorrow at 03:00.

6. **Run Now works:**
   Click "Run Now" on Clear Thumbnail Cache. Button shows spinner + "Running…". On completion, "Last run" updates to "Just now" and status badge shows "Success" or "Error".

7. **Run Now survives refresh:**
   Click "Run Now" on Library Sync. Immediately refresh the browser. Confirm the button still shows "Running…" and the mutation completes (last run updates).

8. **Custom cron:**
   Select "Custom" from a task dropdown. Enter `* * * * *`. Tab away to blur. Confirm `PATCH` fires with the custom expression. After ~1 minute, confirm `lastRunAt` updates in the DB.

9. **Disabled task:**
   Select "Disabled". Confirm `PATCH` fires with `{"enabled":false}`. "Next run" shows "—".

10. **DB schema:**
    ```bash
    sqlite3 /config/posterama.db ".schema scheduled_tasks"
    ```
    Expected:
    ```
    CREATE TABLE `scheduled_tasks` (`id` text PRIMARY KEY NOT NULL, `label` text NOT NULL, `enabled` integer DEFAULT 0 NOT NULL, `cron_expr` text DEFAULT '0 3 * * *' NOT NULL, `last_run_at` integer, `last_run_status` text, `last_run_error` text);
    ```
