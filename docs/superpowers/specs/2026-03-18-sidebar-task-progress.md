# Sidebar Task Progress — Design Spec

**Date:** 2026-03-18  
**Status:** ✅ Implemented

## Goal

Show all currently running background tasks with live progress bars in the sidebar footer, visible at all times without navigating to the Schedule page. When the sidebar is collapsed to icon-only mode, show a spinning icon with a tooltip summary instead.

---

## 1. API — add `progress` to `ScheduledTaskResponse`

**File:** `app/api/schedule/route.ts`

### Type change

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

### Handler change

In the `GET` handler, import `getProgress` from `@/lib/progress` and populate the field:

```ts
import { getProgress } from "@/lib/progress"

// inside .map():
progress: isTaskRunning(row.id) ? getProgress(row.id) : null,
```

If the task is not running, `progress` is `null`. If the task is running but hasn't emitted progress yet, `getProgress` returns `null` too — handled the same way.

---

## 2. Schedule page — remove per-task progress polling

**File:** `app/schedule/page.tsx`

### Remove per-task `useQuery` in `TaskSection`

`TaskSection` currently has:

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

Remove this entirely. Also remove the now-unused imports:

```ts
import type { TaskProgress } from "@/lib/progress"
```

and from the `useQuery` / `useMutation` / `useQueryClient` import line, remove `useQuery` only if it is not used elsewhere in the file (it is used in the main page component, so leave it — only the `TaskProgress` type import is removed). Replace all references to `progress` with `task.progress`.

```ts
// Before:
const showProgress = task.running && progress != null && progress.total > 0
// ...
{progress!.current} / {progress!.total}
Math.round((progress!.current / progress!.total) * 100)

// After:
const showProgress = task.running && task.progress != null && task.progress.total > 0
// ...
{task.progress!.current} / {task.progress!.total}
Math.round((task.progress!.current / task.progress!.total) * 100)
```

### Update polling rate

Change the schedule page's `refetchInterval` from `2_000` to `1_000` when running:

```ts
refetchInterval: (query) => {
  const data = query.state.data as ScheduledTaskResponse[] | undefined
  return data?.some((t) => t.running) ? 1_000 : false
},
```

The `TaskSection` component's props type must also be updated to reflect the new `progress` field on `ScheduledTaskResponse`:

```ts
// TaskSection receives the full task object — no prop signature change needed
// since task: ScheduledTaskResponse already includes progress after the type update
```

---

## 3. Sidebar — running tasks in footer

**File:** `components/app-sidebar.tsx`

### New query

The sidebar polls `["scheduled-tasks"]` — the **same query key** the schedule page uses, so TanStack Query deduplicates the requests. Add to `AppSidebar`:

```ts
import type { ScheduledTaskResponse } from "@/app/api/schedule/route"
import { Loader2 } from "lucide-react"  // add to existing lucide import
import { Progress } from "@/components/ui/progress"

async function fetchTasks(signal: AbortSignal): Promise<ScheduledTaskResponse[]> {
  const res = await fetch("/api/schedule", { signal })
  if (!res.ok) return []
  return (await res.json()) as ScheduledTaskResponse[]
}

// inside AppSidebar:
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

Note: idle polling is `2_000` (not `false`) so the sidebar detects when a task starts without needing another trigger.

### Footer structure

Replace the existing `SidebarFooter` content with:

```tsx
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

### Collapsed behaviour

- When `collapsible="icon"` is active, `group-data-[collapsible=icon]:hidden` hides the label/progress/count div
- Only the `Loader2 animate-spin` icon is visible
- The `tooltip` prop on `SidebarMenuButton` shows `"Quick Sync (42 / 100)"` or `"Quick Sync"` as appropriate
- The `SidebarSeparator` above the running section carries `className="group-data-[collapsible=icon]:hidden"` so it disappears when the sidebar is collapsed to icon mode (the sidebar outer element carries both `group` and `data-collapsible="icon"` in collapsed state, which activates the Tailwind variant)

### Partial-width separator between tasks

Each task item after the first gets `className={i > 0 ? "border-t mx-2 pt-1" : undefined}` — a top border on the item itself, inset by `mx-2`, acting as a partial-width divider without rendering a full `<SidebarSeparator>`.

---

## 4. No-progress tasks

Tasks like `clear-thumbnails` don't emit `setProgress` calls, so `task.progress` will be `null` even while running. Those show `"Running…"` in place of the progress bar and count. In collapsed mode, the tooltip shows just the task label.

---

## 5. Dead code removal

**File:** `app/api/schedule/[id]/progress/route.ts`

Delete this file entirely. Once `progress` is embedded in the main `GET /api/schedule` response, no client polls this endpoint anymore.

---

## File Map

| File | Change |
|------|--------|
| `app/api/schedule/route.ts` | Add `progress` field to type + GET handler |
| `app/schedule/page.tsx` | Remove per-task progress `useQuery`; remove `TaskProgress` import; read `task.progress` directly; change poll rate to 1s |
| `components/app-sidebar.tsx` | Add `["scheduled-tasks"]` query; add running tasks section in `SidebarFooter` |
| `app/api/schedule/[id]/progress/route.ts` | **Delete** — dead code after progress is inlined into schedule response |

---

## Invariants

- The sidebar and schedule page share query key `["scheduled-tasks"]` — only one HTTP request fires regardless of which is mounted
- No new API endpoints added
- The `progress` field is `null` when `running: false` — consumers must guard on `running && progress != null`
- `border-t mx-2` divider only appears between tasks (not before the first, not after the last)
