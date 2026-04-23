"use client"

import * as React from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { Library, Play, RefreshCw, RotateCcw, Rss, Tag, Trash2, Tv, Wrench, X } from "lucide-react"
import { toast } from "sonner"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import {
  Card, CardContent, CardHeader, CardTitle,
} from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { Checkbox } from "@/components/ui/checkbox"
import { StatsGrid, StatsGridSkeleton } from "@/components/stats-grid"
import { formatDistanceToNow } from "date-fns"
import { formatAbsolute } from "@/lib/format-date"
import { useServerTimezone } from "@/hooks/use-server-timezone"
import { SHORT_SCHEDULE_PRESETS, LONG_SCHEDULE_PRESETS } from "@/lib/schedule-presets"
import type { ScheduledTaskResponse } from "@/app/api/schedule/route"
import type { CacheStats } from "@/lib/cache"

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
      <StatsGridSkeleton count={6} className="sm:grid-cols-6" />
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
      {/* Unconditional: TMDB cache is always present in practice */}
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

function MaintenanceSkeleton() {
  return (
    <SkeletonCard>
      <TaskSectionSkeleton />
      <Separator />
      <TaskSectionSkeleton />
    </SkeletonCard>
  )
}

// ---------- helpers ----------

function getSelectValue(
  task: ScheduledTaskResponse,
  presets: ReadonlyArray<{ label: string; value: string }>
): string {
  if (!task.enabled) return "disabled"
  const preset = presets.find((p) => p.value === task.cronExpr)
  return preset ? preset.value : "custom"
}

function formatRelative(ts: number | null): string {
  if (!ts) return "Never"
  return formatDistanceToNow(new Date(ts), { addSuffix: true })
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
  presets: ReadonlyArray<{ label: string; value: string }>
  isCancelling: boolean
  onRun: (id: string) => void
  onCancel: (id: string) => void
  onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string; runAfterLibrarySync?: boolean }) => void
  extraControls?: React.ReactNode
}

function TaskSection({
  task, icon: Icon, description, presets,
  isCancelling, onRun, onCancel, onPatch, extraControls,
}: TaskSectionProps) {
  const timezone = useServerTimezone()
  const [localSelectValue, setLocalSelectValue] = React.useState(() => getSelectValue(task, presets))
  const [customCron, setCustomCron] = React.useState(task.cronExpr)

  React.useEffect(() => {
    setLocalSelectValue(getSelectValue(task, presets))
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

  const showProgress = task.running && task.progress != null && task.progress.total > 0

  return (
    <div className="flex flex-col gap-4">
      {/* Header row: title + buttons */}
      <div className="flex flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-0.5">
          <p className="flex items-center gap-2 text-xs font-medium">
            <Icon className="size-4" aria-hidden="true" />
            {task.label}
          </p>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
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
            <SelectGroup>
              <SelectItem value="disabled">Disabled</SelectItem>
              {presets.map((p) => (
                <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
              ))}
              <SelectItem value="custom">Custom</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        {localSelectValue === "custom" && (
          <Input
            value={customCron}
            onChange={(e) => setCustomCron(e.target.value)}
            onBlur={handleCustomBlur}
            placeholder="0 3 * * *"
            className="w-36 font-mono"
            aria-label="Custom cron expression"
          />
        )}
      </div>

      {extraControls}

      {/* Bottom row: run times (left) + progress (right) */}
      <div className="flex items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Last run:</span>
            <span className="text-xs">{formatRelative(task.lastRunAt)}</span>
            {task.lastRunStatus === "success" && (
              <Badge variant="outline">Success</Badge>
            )}
            {task.lastRunStatus === "error" && (
              <Badge variant="destructive">Error</Badge>
            )}
          </div>
          {task.lastRunStatus === "error" && task.lastRunError && (
            <p className="text-xs text-destructive truncate max-w-48">{task.lastRunError}</p>
          )}
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Next run:</span>
            <span className="text-xs">{task.nextRun ? formatAbsolute(task.nextRun, timezone) : "—"}</span>
          </div>
        </div>
        <div className="flex-1">
          {showProgress && (
            <div className="flex flex-col gap-1.5 items-end">
              <span className="text-xs text-muted-foreground">
                {task.progress!.current} / {task.progress!.total}
              </span>
              <Progress
                value={Math.round((task.progress!.current / task.progress!.total) * 100)}
                className="h-2 w-full"
              />
            </div>
          )}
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
        <p className="text-xs font-medium">{stat.label} Cache</p>
        <Button
          variant="destructive"
          size="sm"
          disabled={isFlushing || stat.totalKeys === 0}
          onClick={onFlush}
        >
          {isFlushing ? <><Spinner data-icon="inline-start" />Flushing…</> : "Flush Cache"}
        </Button>
      </div>
      <StatsGrid
        className="sm:grid-cols-6"
        items={[
          { label: "Hits",     value: stat.hits.toLocaleString() },
          { label: "Misses",   value: stat.misses.toLocaleString() },
          { label: "Hit rate", value: hitRate(stat.hits, stat.misses) },
          { label: "Keys",     value: stat.totalKeys.toLocaleString() },
          { label: "Size",     value: formatBytes(stat.sizeBytes) },
          { label: "Requests", value: (stat.hits + stat.misses).toLocaleString() },
        ]}
      />
    </div>
  )
}

// ---------- TaskCard (shared card chrome) ----------

function TaskCard({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ElementType
  title: string
  children: React.ReactNode
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className="size-4" aria-hidden="true" />
          {title}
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
  "library-sync":        "Match unmatched poster directories. Priority: Plex GUID → TMDB ID → IMDb ID → title search. Skips already-matched titles.",
  "library-resync":      "Clear all non-manual matches and re-match every poster directory from scratch. Same priority chain as Quick Sync. Use after bulk folder renames or when matches are stale.",
  "plex-recently-added": "Fetch items added to Plex since the last run. Creates missing poster folders, matches via Plex GUID, and upgrades any existing search/TMDB matches to Plex.",
  "plex-collection-sync": "Pull all collections from Plex, create their poster folders, link member movies, and attempt TMDB enrichment. Removes DB entries for collections no longer in Plex.",
  "normalize-folders":   "Rename poster directories to Plex canonical names and merge duplicates that resolve to the same TMDB ID. Requires Plex credentials and library keys to be configured.",
}

function SyncCard({
  syncTask, resyncTask, tmdbCache,
  isCancelling, cancelVariables,
  onRun, onCancel, onPatch,
  onFlushTmdb, isFlushingTmdb,
}: SyncCardProps) {
  return (
    <TaskCard icon={Tag} title="Metadata">
      <TaskSection
        task={syncTask}
        icon={RefreshCw}
        description={SYNC_DESCRIPTIONS["library-sync"]!}
        presets={LONG_SCHEDULE_PRESETS}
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
        presets={LONG_SCHEDULE_PRESETS}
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
    </TaskCard>
  )
}

// ---------- PlexCard ----------

function PlexCard({
  recentlyAddedTask,
  collectionSyncTask,
  isCancelling,
  cancelVariables,
  onRun,
  onCancel,
  onPatch,
}: {
  recentlyAddedTask: ScheduledTaskResponse
  collectionSyncTask: ScheduledTaskResponse
  isCancelling: boolean
  cancelVariables: string | undefined
  onRun: (id: string) => void
  onCancel: (id: string) => void
  onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string }) => void
}) {
  return (
    <TaskCard icon={Tv} title="Plex">
      <TaskSection
        task={recentlyAddedTask}
        icon={Rss}
        description={SYNC_DESCRIPTIONS["plex-recently-added"]!}
        presets={SHORT_SCHEDULE_PRESETS}
        isCancelling={isCancelling && cancelVariables === recentlyAddedTask.id}
        onRun={onRun}
        onCancel={onCancel}
        onPatch={onPatch}
      />
      <Separator />
      <TaskSection
        task={collectionSyncTask}
        icon={Library}
        description={SYNC_DESCRIPTIONS["plex-collection-sync"]!}
        presets={LONG_SCHEDULE_PRESETS}
        isCancelling={isCancelling && cancelVariables === collectionSyncTask.id}
        onRun={onRun}
        onCancel={onCancel}
        onPatch={onPatch}
      />
    </TaskCard>
  )
}

// ---------- MaintenanceCard ----------

function MaintenanceCard({
  normalizeTask,
  clearTask,
  isCancelling,
  cancelVariables,
  onRun,
  onCancel,
  onPatch,
}: {
  normalizeTask: ScheduledTaskResponse
  clearTask: ScheduledTaskResponse
  isCancelling: boolean
  cancelVariables: string | undefined
  onRun: (id: string) => void
  onCancel: (id: string) => void
  onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string; runAfterLibrarySync?: boolean }) => void
}) {
  return (
    <TaskCard icon={Wrench} title="Maintenance">
      <TaskSection
        task={normalizeTask}
        icon={RefreshCw}
        description={SYNC_DESCRIPTIONS["normalize-folders"]!}
        presets={LONG_SCHEDULE_PRESETS}
        isCancelling={isCancelling && cancelVariables === normalizeTask.id}
        onRun={onRun}
        onCancel={onCancel}
        onPatch={onPatch}
        extraControls={
          <div className="flex items-center gap-2">
            <Checkbox
              id="normalize-auto-run"
              checked={normalizeTask.runAfterLibrarySync === 1}
              onCheckedChange={(checked) =>
                onPatch(normalizeTask.id, { runAfterLibrarySync: !!checked })
              }
            />
            <label htmlFor="normalize-auto-run" className="text-xs text-muted-foreground cursor-pointer">
              Auto-run after library sync
            </label>
          </div>
        }
      />
      <Separator />
      <TaskSection
        task={clearTask}
        icon={Trash2}
        description="Delete all cached WebP thumbnails. They will be regenerated automatically on next view."
        presets={LONG_SCHEDULE_PRESETS}
        isCancelling={isCancelling && cancelVariables === clearTask.id}
        onRun={onRun}
        onCancel={onCancel}
        onPatch={onPatch}
      />
    </TaskCard>
  )
}

// ---------- Page ----------

export default function SchedulePage() {
  const queryClient = useQueryClient()
  const cancelledTaskIds = React.useRef(new Set<string>())

  const { data: tasks = [], isLoading } = useQuery({
    queryKey: ["scheduled-tasks"],
    staleTime: 30_000,
    queryFn: async (): Promise<ScheduledTaskResponse[]> => {
      const r = await fetch("/api/schedule")
      if (!r.ok) throw new Error("Failed to load tasks")
      return (await r.json()) as ScheduledTaskResponse[]
    },
    // Poll at 1 s while any task is running; idle otherwise.
    // staleTime suppresses focus/reconnect refetches; refetchInterval fires independently.
    refetchInterval: (query) => {
      const data = query.state.data as ScheduledTaskResponse[] | undefined
      return data?.some((t) => t.running) ? 1_000 : false
    },
  })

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

  const tmdbCache = cacheStats.find((c) => c.name === "tmdb") ?? null

  const patchMutation = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: { enabled?: boolean; cronExpr?: string; runAfterLibrarySync?: boolean } }) => {
      const r = await fetch(`/api/schedule/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      })
      if (!r.ok) throw new Error("Update failed")
      return (await r.json()) as ScheduledTaskResponse
    },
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
    onMutate: (id) => {
      cancelledTaskIds.current.add(id)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["scheduled-tasks"] })
    },
    onError: (_, id) => {
      cancelledTaskIds.current.delete(id)
      toast.error("Failed to cancel task")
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

  const runNowMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/schedule/${id}/run`, { method: "POST" })
      if (!r.ok) throw new Error("Run failed")
      return (await r.json()) as ScheduledTaskResponse
    },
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
      queryClient.setQueryData(
        ["scheduled-tasks"],
        (old: ScheduledTaskResponse[] | undefined) =>
          old ? old.map((t) => (t.id === data.id ? data : t)) : old,
      )
      if (cancelledTaskIds.current.has(data.id)) {
        cancelledTaskIds.current.delete(data.id)
        return
      }
      if (data.lastRunStatus === "error") {
        toast.error(`${data.label} failed${data.lastRunError ? `: ${data.lastRunError}` : ""}`)
      } else {
        toast.success(`${data.label} completed`)
      }
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ["scheduled-tasks"] })
      toast.error("Task failed")
    },
  })

  const syncTask         = tasks.find((t) => t.id === "library-sync")
  const resyncTask       = tasks.find((t) => t.id === "library-resync")
  const clearTask        = tasks.find((t) => t.id === "clear-thumbnails")
  const normalizeTask    = tasks.find((t) => t.id === "normalize-folders")
  const plexWatcherTask  = tasks.find((t) => t.id === "plex-recently-added")
  const plexCollectionTask = tasks.find((t) => t.id === "plex-collection-sync")

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium">Tasks</h1>
      </header>

      <main id="main-content" className="flex-1 p-6">
        <div className="flex flex-col gap-6 max-w-2xl">
          {isLoading ? (
            <>
              <MetadataSkeleton />
              <PlexSkeleton />
              <MaintenanceSkeleton />
            </>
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
              {plexWatcherTask && plexCollectionTask && (
                <PlexCard
                  recentlyAddedTask={plexWatcherTask}
                  collectionSyncTask={plexCollectionTask}
                  isCancelling={cancelMutation.isPending}
                  cancelVariables={cancelMutation.variables}
                  onRun={(id) => runNowMutation.mutate(id)}
                  onCancel={(id) => cancelMutation.mutate(id)}
                  onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
                />
              )}
              {normalizeTask && clearTask && (
                <MaintenanceCard
                  normalizeTask={normalizeTask}
                  clearTask={clearTask}
                  isCancelling={cancelMutation.isPending}
                  cancelVariables={cancelMutation.variables}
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
