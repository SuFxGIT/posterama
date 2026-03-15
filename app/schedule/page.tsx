"use client"

import * as React from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Play, RefreshCw, RotateCcw, Trash2, Clock, X } from "lucide-react"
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
  isCancelling: boolean
  onRun: (id: string) => void
  onCancel: (id: string) => void
  onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string }) => void
}

function TaskCard({ task, isRunning, isCancelling, onRun, onCancel, onPatch }: TaskCardProps) {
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

  // Poll progress endpoint while task is running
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

  const cancelMutation = useMutation({
    mutationFn: (id: string) =>
      fetch(`/api/schedule/${id}/cancel`, { method: "POST" }).then((r) => {
        if (!r.ok) throw new Error("Cancel failed")
        return r.json()
      }),
    onError: () => toast.error("Failed to cancel task"),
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
                isCancelling={cancelMutation.isPending && cancelMutation.variables === task.id}
                onRun={runNow}
                onCancel={(id) => cancelMutation.mutate(id)}
                onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
              />
            ))
          )}
        </div>
      </main>
    </div>
  )
}
