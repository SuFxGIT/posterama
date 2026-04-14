# Sidebar Task Progress Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: ✅ Implemented**

**Goal:** Show live progress bars for running background tasks in the sidebar footer, eliminating the redundant per-task polling on the schedule page.

**Architecture:** Inline `progress` into the existing `GET /api/schedule` response so all consumers share the same `["scheduled-tasks"]` TanStack Query key and get progress in one fetch. The sidebar polls this endpoint and renders running tasks above the ThemeToggle. The schedule page stops spawning per-task progress queries and reads `task.progress` directly.

**Tech Stack:** Next.js 16 App Router, TanStack Query v5, shadcn/ui (radix-lyra), lucide-react

---

### Task 1: Add `progress` field to `GET /api/schedule`

**Skills:** `next-best-practices`

**Files:**
- Modify: `app/api/schedule/route.ts`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:next-best-practices`

- [ ] **Step 2: Add `progress` to the type and handler**

  In `app/api/schedule/route.ts`, make the following two changes:

  **Add import** after the existing imports:
  ```ts
  import { getProgress } from "@/lib/progress"
  ```

  **Add field to type:**
  ```ts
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
    progress: { current: number; total: number } | null  // ← new
  }
  ```

  **Populate it in the GET handler map:**
  ```ts
  const result: ScheduledTaskResponse[] = rows.map((row) => ({
    ...row,
    nextRun: computeNextRun(row.enabled, row.cronExpr),
    running: isTaskRunning(row.id),
    progress: isTaskRunning(row.id) ? getProgress(row.id) : null,
  }))
  ```

- [ ] **Step 3: Typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 4: Commit**

  ```bash
  git add app/api/schedule/route.ts
  git commit -m "feat: add progress field to ScheduledTaskResponse"
  ```

---

### Task 2: Refactor schedule page to use `task.progress` directly

**Skills:** `tanstack-query`

**Files:**
- Modify: `app/schedule/page.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:tanstack-query`

- [ ] **Step 2: Remove `TaskProgress` import**

  Remove this line from the imports at the top of `app/schedule/page.tsx`:
  ```ts
  import type { TaskProgress } from "@/lib/progress"
  ```

  > **Note:** Do NOT remove `useQuery` from `import { useQuery, useMutation, useQueryClient }` — it is still used by the main `["scheduled-tasks"]` and `["cache-stats"]` queries on the page.

- [ ] **Step 3: Remove per-task `useQuery` from `TaskSection`**

  Inside `TaskSection`, delete the entire `useQuery` block:
  ```ts
  const { data: progress } = useQuery<TaskProgress | null>({
    queryKey: ["task-progress", task.id],
    queryFn: (): Promise<TaskProgress | null> =>
      fetch(`/api/schedule/${task.id}/progress`).then((r) => r.json()),
    enabled: task.running,
    refetchInterval: 500,
    refetchIntervalInBackground: false,
  })
  ```

- [ ] **Step 4: Replace `progress` references with `task.progress`**

  The `showProgress` line and all subsequent uses of `progress!` must change.

  **Before:**
  ```ts
  const showProgress = task.running && progress != null && progress.total > 0
  ```
  **After:**
  ```ts
  const showProgress = task.running && task.progress != null && task.progress.total > 0
  ```

  **Before (in JSX):**
  ```tsx
  {progress!.current} / {progress!.total}
  ```
  **After:**
  ```tsx
  {task.progress!.current} / {task.progress!.total}
  ```

  **Before (Progress value):**
  ```tsx
  value={Math.round((progress!.current / progress!.total) * 100)}
  ```
  **After:**
  ```tsx
  value={Math.round((task.progress!.current / task.progress!.total) * 100)}
  ```

- [ ] **Step 5: Speed up poll rate to 1 s when tasks are running**

  In the main page `useQuery` for `["scheduled-tasks"]`, change the `refetchInterval` callback:

  **Before:**
  ```ts
  // Poll at 2 s while any task is running; idle otherwise.
  // staleTime suppresses focus/reconnect refetches; refetchInterval fires independently.
  refetchInterval: (query) => {
    const data = query.state.data as ScheduledTaskResponse[] | undefined
    return data?.some((t) => t.running) ? 2_000 : false
  },
  ```
  **After:**
  ```ts
  // Poll at 1 s while any task is running; idle otherwise.
  // staleTime suppresses focus/reconnect refetches; refetchInterval fires independently.
  refetchInterval: (query) => {
    const data = query.state.data as ScheduledTaskResponse[] | undefined
    return data?.some((t) => t.running) ? 1_000 : false
  },
  ```

- [ ] **Step 6: Typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 7: Commit**

  ```bash
  git add app/schedule/page.tsx
  git commit -m "refactor: remove per-task progress query, read task.progress directly"
  ```

---

### Task 3: Add running tasks section to sidebar footer

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Modify: `components/app-sidebar.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:shadcn`
  - `superpowers:tanstack-query`

- [ ] **Step 2: Add new imports**

  In `components/app-sidebar.tsx`, extend the existing imports:

  Add `Loader2` to the existing lucide-react import:
  ```ts
  import { FolderOpen, Settings, Sun, Moon, Film, Tv, LayoutDashboard, Clock, Loader2 } from "lucide-react"
  ```

  Add after the existing shadcn sidebar imports block:
  ```ts
  import { Progress } from "@/components/ui/progress"
  import type { ScheduledTaskResponse } from "@/app/api/schedule/route"
  ```

- [ ] **Step 3: Add `fetchTasks` helper and query inside `AppSidebar`**

  Add `fetchTasks` function after `fetchFolders` (before `ThemeToggle`):
  ```ts
  async function fetchTasks(signal: AbortSignal): Promise<ScheduledTaskResponse[]> {
    const res = await fetch("/api/schedule", { signal })
    if (!res.ok) return []
    return (await res.json()) as ScheduledTaskResponse[]
  }
  ```

  Inside `AppSidebar`, after the existing `folders` query, add:
  ```ts
  const { data: tasks = [] } = useQuery({
    queryKey: ["scheduled-tasks"],
    queryFn: ({ signal }) => fetchTasks(signal),
    refetchInterval: (query) => {
      const data = query.state.data as ScheduledTaskResponse[] | undefined
      return data?.some((t) => t.running) ? 1_000 : 2_000
    },
    refetchIntervalInBackground: false,
  })

  const runningTasks = tasks.filter((t) => t.running)
  ```

  Note: idle polling is `2_000` (not `false`) so the sidebar detects when a task starts.

- [ ] **Step 4: Replace `SidebarFooter` content**

  Replace the existing footer:
  ```tsx
  {/* Footer: dark mode toggle */}
  <SidebarFooter>
    <div className="flex items-center justify-end px-2 py-1">
      <ThemeToggle />
    </div>
  </SidebarFooter>
  ```

  With:
  ```tsx
  {/* Footer: running tasks + theme toggle */}
  <SidebarFooter>
    {runningTasks.length > 0 && (
      <>
        <SidebarSeparator className="group-data-[collapsible=icon]:hidden" />
        <SidebarMenu>
          {runningTasks.map((task, i) => {
            const hasProgress = task.progress != null && task.progress.total > 0
            const tooltipLabel = hasProgress
              ? `${task.label} (${task.progress!.current} / ${task.progress!.total})`
              : task.label

            return (
              <SidebarMenuItem
                key={task.id}
                className={i > 0 ? "border-t mx-2 pt-1" : undefined}
              >
                <SidebarMenuButton asChild tooltip={tooltipLabel} className="h-auto">
                  <Link href="/schedule">
                    <Loader2 className="animate-spin shrink-0" aria-hidden="true" />
                    <div className="flex flex-col gap-1 min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
                      <span className="text-xs font-medium truncate">{task.label}</span>
                      {hasProgress ? (
                        <>
                          <Progress
                            value={Math.round((task.progress!.current / task.progress!.total) * 100)}
                            className="h-1"
                          />
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {task.progress!.current} / {task.progress!.total}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">Running…</span>
                      )}
                    </div>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )
          })}
        </SidebarMenu>
      </>
    )}
    <div className="flex items-center justify-end px-2 py-1">
      <ThemeToggle />
    </div>
  </SidebarFooter>
  ```

- [ ] **Step 5: Typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 6: Commit**

  ```bash
  git add components/app-sidebar.tsx
  git commit -m "feat: show running task progress in sidebar footer"
  ```

---

### Task 4: Delete dead progress endpoint

**Skills:** none

**Files:**
- Delete: `app/api/schedule/[id]/progress/route.ts`

- [ ] **Step 1: Delete the file**

  ```bash
  rm app/api/schedule/[id]/progress/route.ts
  ```

- [ ] **Step 2: Verify no remaining references**

  ```bash
  grep -r "schedule/.*progress" app/ components/ --include="*.ts" --include="*.tsx"
  ```
  Expected: no output.

- [ ] **Step 3: Typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 4: Commit**

  ```bash
  git add -A
  git commit -m "chore: delete dead per-task progress API endpoint"
  ```

---

## Manual Verification

After all tasks complete:

1. Start dev server: `npm run dev`
2. Trigger a task (e.g. Quick Sync) from the Schedule page
3. Verify:
   - Progress bar appears in sidebar footer while running
   - Sidebar collapsed to icon-only shows spinning `Loader2` with correct tooltip
   - Schedule page still shows progress bar (now reading `task.progress`)
   - After task completes, sidebar footer returns to just the ThemeToggle
   - Refreshing mid-task restores the progress display within ~1s
