# Task Progress Bar Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show a real-time progress bar + "N / total" count while scheduled tasks are running.

**Architecture:** In-memory global progress store (HMR-safe, same `global` pattern as `_posteramaJobs`). Task handlers accept an `onProgress` callback and call it per item. A new GET `/api/schedule/[id]/progress` endpoint serves current progress. The UI polls it every 500 ms via `useQuery({ enabled: isRunning, refetchInterval: 500 })`.

**Tech Stack:** node-cron, drizzle-orm + better-sqlite3, Next.js App Router, TanStack Query v5, shadcn/ui (radix-lyra), lucide-react

---

## Critical files

| File | Change |
|------|--------|
| `lib/progress.ts` | NEW — global HMR-safe progress store |
| `lib/sync.ts` | Add `onProgress` param to `syncAllFolders` + `syncFolder` |
| `lib/thumbnails.ts` | Add `onProgress` param to `clearThumbnails` |
| `lib/scheduler.ts` | Wire `onProgress` callbacks in `runTask` |
| `app/api/schedule/[id]/progress/route.ts` | NEW — GET endpoint |
| `components/ui/progress.tsx` | Install via shadcn CLI |
| `app/schedule/page.tsx` | Poll progress; render `<Progress>` bar; reorganise card layout |

---

### Task 1: `lib/progress.ts` — global progress store

**Skills:** `none`

**Files:**
- Create: `lib/progress.ts`

- [ ] **Step 1: Create `lib/progress.ts`**

```ts
// lib/progress.ts — server-only
export interface TaskProgress {
  current: number
  total: number
}

const g = global as typeof globalThis & {
  _posteramaProgress?: Map<string, TaskProgress>
}
if (!g._posteramaProgress) g._posteramaProgress = new Map()
const store = g._posteramaProgress

export function setProgress(taskId: string, progress: TaskProgress): void {
  store.set(taskId, { ...progress })
}

export function getProgress(taskId: string): TaskProgress | null {
  return store.get(taskId) ?? null
}

export function clearProgress(taskId: string): void {
  store.delete(taskId)
}
```

- [ ] **Step 2: Verify `npm run typecheck` passes**

- [ ] **Step 3: Commit**

```bash
git add lib/progress.ts
git commit -m "feat: add in-memory task progress store"
```

---

### Task 2: Modify `lib/sync.ts`

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/sync.ts`

- [ ] **Step 1: Load skills** — Read the `drizzle-orm` skill in full before proceeding.

- [ ] **Step 2: Read `lib/sync.ts` in full** to understand the existing loop structure before modifying.

- [ ] **Step 3: Add `onProgress` to `syncFolder`**

Add the parameter `onProgress?: (increment: number) => void` to `syncFolder`. Call `onProgress?.(1)` at the end of each iteration of the `for (const title of targets)` loop — in both the `try` body and the `catch` block — so every item (matched, skipped, or errored) increments the counter.

Signature change:
```ts
export async function syncFolder(
  folderId: string,
  force: boolean,
  onProgress?: (increment: number) => void
): Promise<FolderSyncResult>
```

Inside the loop, at each exit point:
```ts
// after matched++:
onProgress?.(1)

// after skipped++ (both skip paths):
onProgress?.(1)

// in catch:
onProgress?.(1)
```

- [ ] **Step 4: Add `onProgress` to `syncAllFolders`**

Add `onProgress?: (current: number, total: number) => void` to `syncAllFolders`.

Before the main folder loop, add a **pre-pass** to count total targets (fast: only readdir + DB filter, no TMDB calls):

```ts
// Pre-pass: count total targets across all folders
let grandTotal = 0
for (const { id: fid } of folders) {
  const f = getAssetFolderById(fid)
  if (!f) continue
  try {
    const existing = db
      .select({ title: posterMatches.title, isManual: posterMatches.isManual })
      .from(posterMatches)
      .where(eq(posterMatches.folderId, fid))
      .all()
    const matchedSet = new Set(existing.map((r) => r.title))
    const manualSet = new Set(
      existing.filter((r) => r.isManual === 1).map((r) => r.title)
    )
    const dirs = readdirSync(f.path, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
    grandTotal += force
      ? dirs.filter((t) => !manualSet.has(t)).length
      : dirs.filter((t) => !matchedSet.has(t)).length
  } catch {
    // folder unreadable — will fail gracefully in main loop
  }
}
onProgress?.(0, grandTotal)
```

Then in the main loop, pass a stateful counter to `syncFolder`:
```ts
let processed = 0
for (const { id } of folders) {
  try {
    await syncFolder(id, force, () => {
      onProgress?.(++processed, grandTotal)
    })
    ...
  } catch (err) {
    ...
  }
}
```

- [ ] **Step 5: Verify `npm run typecheck` passes**

- [ ] **Step 6: Commit**

```bash
git add lib/sync.ts
git commit -m "feat: add onProgress callback to syncAllFolders and syncFolder"
```

---

### Task 3: Modify `lib/thumbnails.ts`

**Skills:** `none`

**Files:**
- Modify: `lib/thumbnails.ts`

- [ ] **Step 1: Read `lib/thumbnails.ts` in full** before modifying.

- [ ] **Step 2: Add `onProgress` to `clearThumbnails`**

`clearThumbnails` already calls `readdirSync(THUMBS_DIR)` so the total is known before deletion starts. Pre-filter to files only before the loop (so `total` is accurate), then emit `onProgress(0, files.length)` before the loop and `onProgress(deleted, files.length)` after each deletion attempt.

```ts
export async function clearThumbnails(
  onProgress?: (current: number, total: number) => void
): Promise<{ deleted: number }> {
  let entries: string[]
  try {
    entries = readdirSync(THUMBS_DIR)
  } catch {
    logger.debug({ msg: "cache_clear_thumbs_dir_missing" })
    return { deleted: 0 }
  }

  // Pre-filter to files so total is accurate
  const files = entries.filter((e) => {
    try { return statSync(join(THUMBS_DIR, e)).isFile() } catch { return false }
  })
  onProgress?.(0, files.length)

  let deleted = 0
  for (const entry of files) {
    const fullPath = join(THUMBS_DIR, entry)
    try {
      unlinkSync(fullPath)
      deleted++
    } catch (err) {
      logger.warn({
        msg: "cache_clear_file_skipped",
        file: entry,
        err: err instanceof Error ? err.message : String(err),
      })
    }
    onProgress?.(deleted, files.length)
  }
  return { deleted }
}
```

- [ ] **Step 3: Verify `npm run typecheck` passes**

- [ ] **Step 4: Commit**

```bash
git add lib/thumbnails.ts
git commit -m "feat: add onProgress callback to clearThumbnails"
```

---

### Task 4: Modify `lib/scheduler.ts`

**Skills:** `none`

**Files:**
- Modify: `lib/scheduler.ts`

- [ ] **Step 1: Read `lib/scheduler.ts` in full** before modifying.

- [ ] **Step 2: Update task handlers and wire progress into `runTask`**

Import `setProgress`, `clearProgress` from `@/lib/progress`.

Change `TASK_HANDLERS` type — handlers now receive the progress callback:
```ts
import { setProgress, clearProgress } from "@/lib/progress"

const TASK_HANDLERS: Record<
  string,
  (onProgress: (current: number, total: number) => void) => Promise<void>
> = {
  "library-sync":     (onP) => syncAllFolders(false, onP).then(() => undefined),
  "library-resync":   (onP) => syncAllFolders(true,  onP).then(() => undefined),
  "clear-thumbnails": (onP) => clearThumbnails(onP).then(() => undefined),
}
```

Update `runTask` to set/clear progress:
```ts
export async function runTask(id: string): Promise<void> {
  const handler = TASK_HANDLERS[id]
  if (!handler) throw new Error(`Unknown task: ${id}`)

  setProgress(id, { current: 0, total: 0 })
  logger.info({ msg: "task_started", taskId: id })
  try {
    await handler((current, total) => setProgress(id, { current, total }))
    clearProgress(id)
    db.update(scheduledTasks)
      .set({ lastRunAt: Date.now(), lastRunStatus: "success", lastRunError: null })
      .where(eq(scheduledTasks.id, id))
      .run()
    logger.info({ msg: "task_completed", taskId: id })
  } catch (err) {
    clearProgress(id)
    const message = err instanceof Error ? err.message : String(err)
    db.update(scheduledTasks)
      .set({ lastRunAt: Date.now(), lastRunStatus: "error", lastRunError: message })
      .where(eq(scheduledTasks.id, id))
      .run()
    logger.error({ msg: "task_failed", taskId: id, err: message })
  }
}
```

- [ ] **Step 3: Verify `npm run typecheck` passes**

- [ ] **Step 4: Commit**

```bash
git add lib/scheduler.ts
git commit -m "feat: wire progress callbacks through scheduler runTask"
```

---

### Task 5: `app/api/schedule/[id]/progress/route.ts`

**Skills:** `nextjs-app-router-fundamentals`

**Files:**
- Create: `app/api/schedule/[id]/progress/route.ts`

- [ ] **Step 1: Load skills** — Read the `nextjs-app-router-fundamentals` skill in full before proceeding.

- [ ] **Step 2: Create the GET endpoint**

```ts
export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { getProgress } from "@/lib/progress"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const progress = getProgress(id)
  return NextResponse.json(progress)
}
```

Returns `null` when task is not running (no entry in store), `{ current, total }` when running.

- [ ] **Step 3: Verify `npm run typecheck` passes**

- [ ] **Step 4: Commit**

```bash
git add "app/api/schedule/[id]/progress/route.ts"
git commit -m "feat: add GET /api/schedule/[id]/progress endpoint"
```

---

### Task 6: Install Progress component + redesign `app/schedule/page.tsx`

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Create: `components/ui/progress.tsx` (via CLI)
- Modify: `app/schedule/page.tsx`

- [ ] **Step 1: Load skills** — Read the `shadcn` and `tanstack-query` skills in full before proceeding.

- [ ] **Step 2: Install the Progress component**

```bash
npx shadcn@latest add progress
```

Review the installed file at `components/ui/progress.tsx` and verify it renders correctly.

- [ ] **Step 3: Read `app/schedule/page.tsx` in full** to understand existing imports and helpers before modifying. Note which imports are already present — particularly `Spinner`, `Play`, `useQuery`, and `usePersistentMutation` — so you know what to keep vs add.

- [ ] **Step 4: Redesign `TaskCard` layout**

The card moves from a fully stacked layout to a two-axis layout. Run Now button moves to the top-right of the card header. Run times move to the bottom-right. Progress bar appears bottom-left when running.

```
┌──────────────────────────────────────────────────┐
│  [Icon] Library Sync           [▶ Run Now]       │  ← CardHeader (justify-between)
│  description text…                               │
├──────────────────────────────────────────────────┤
│  [Daily at 3 AM  ▾]  [custom input?]            │  ← schedule picker row
│                                                  │
│  ████████░░░░░         Last run: 2h ago [OK]     │  ← bottom row (flex justify-between)
│  42 / 120              Next run: Tue Apr 1       │
└──────────────────────────────────────────────────┘
```

Add imports at the top of the file:
```tsx
import { Progress } from "@/components/ui/progress"
import type { TaskProgress } from "@/lib/progress"
```

Replace the `TaskCard` function with:

```tsx
function TaskCard({ task, isRunning, onRun, onPatch }: TaskCardProps) {
  const meta = TASK_META[task.id]
  const Icon = meta?.icon ?? Clock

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
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <CardTitle className="flex items-center gap-2">
            <Icon className="size-4" aria-hidden="true" />
            {task.label}
          </CardTitle>
          <CardDescription>{meta?.description}</CardDescription>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={isRunning}
          onClick={() => onRun(task.id)}
          className="shrink-0"
        >
          {isRunning ? (
            <><Spinner data-icon="inline-start" />Running…</>
          ) : (
            <><Play data-icon="inline-start" />Run Now</>
          )}
        </Button>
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

        {/* Bottom row: progress (left) + run times (right) */}
        <div className="flex items-end justify-between gap-4">
          {/* Left: progress bar — only while running and total is known */}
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

          {/* Right: last run + next run */}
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
      </CardContent>
    </Card>
  )
}
```

- [ ] **Step 5: Verify no TypeScript errors**

```bash
npm run typecheck
npm run lint
```

- [ ] **Step 6: Commit**

```bash
git add components/ui/progress.tsx app/schedule/page.tsx
git commit -m "feat: show real-time progress bar for running scheduled tasks; reorganise task card layout"
```

---

## Verification

1. **Thumbnail clear progress**: Run library sync first (to generate thumbnails), then click Run Now on "Clear Thumbnail Cache". Confirm progress bar fills 0→100% and count increments.
2. **Library sync progress**: With an asset folder containing unmatched dirs, run Library Sync. Confirm bar appears and increments per directory.
3. **Idle state**: No task running → Network tab shows no `/progress` requests (polling is disabled when `isRunning` is false).
4. **Task completes**: After mutation resolves, progress bar disappears, spinner gone.
5. **Empty total**: Brief moment when `total=0` (pre-count) — spinner shows, bar does not render yet.
6. **Type check**: `npm run typecheck` — no errors.
7. **Lint**: `npm run lint` — no errors.
