// lib/scheduler.ts — server-only singleton scheduler
import { schedule, type ScheduledTask } from "node-cron"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { scheduledTasks } from "@/lib/schema"
import { syncAllFolders } from "@/lib/sync"
import { clearThumbnails } from "@/lib/thumbnails"
import { plexRecentlyAddedSync } from "@/lib/plex-watcher"
import { plexCollectionSync } from "@/lib/plex-collection-sync"
import { syncAllTemplateRepos } from "@/lib/template-repos"
import { setProgress, clearProgress } from "@/lib/progress"
import { logger } from "@/lib/logger"
import { recordActivity } from "@/lib/activity"
import { createMissingAll, purgeTrashTask } from "@/lib/housekeeping/tasks"

// Hourly checks that would flood the Activity log; they still log failures there.
const QUIET_TASKS = new Set(["plex-recently-added", "purge-asset-trash"])

function taskLabel(id: string): string {
  return db.select({ label: scheduledTasks.label }).from(scheduledTasks).where(eq(scheduledTasks.id, id)).get()?.label ?? id
}

// Tasks sharing a group value are mutually exclusive — a later caller waits for the
// running group member to finish, then executes itself. See CLAUDE.md for group
// membership rationale and rules for adding new tasks to this map.
const TASK_MUTEX_GROUPS: Record<string, string> = {
  "library-sync":      "library",
  "library-resync":    "library",
}

// Task registry — add new tasks here only
const TASK_HANDLERS: Record<
  string,
  (signal: AbortSignal, onProgress: (current: number, total: number) => void) => Promise<void>
> = {
  "library-sync":          (sig, onP) => syncAllFolders(false, onP, sig).then(() => undefined),
  "library-resync":        (sig, onP) => syncAllFolders(true,  onP, sig).then(() => undefined),
  "clear-thumbnails":      (sig, onP) => clearThumbnails(onP, sig).then(() => undefined),
  "plex-recently-added":   (sig, onP) => plexRecentlyAddedSync(sig, onP),
  "plex-collection-sync":  (sig, onP) => plexCollectionSync(sig, onP),
  "repos-sync":            () => syncAllTemplateRepos(),
  "create-asset-folders":  (sig, onP) => createMissingAll(sig, onP),
  "purge-asset-trash":     () => purgeTrashTask(),
}

// Store both guard flag and jobs Map on global so they survive HMR module reloads.
// A module-level Map would reset on each hot reload while the guard flag persists,
// causing cron jobs to silently stop firing.
const g = global as typeof globalThis & {
  _posteramaScheduler?: boolean
  _posteramaJobs?: Map<string, ScheduledTask>
  _posteramaCancelControllers?: Map<string, AbortController>
  _posteramaRunPromises?: Map<string, Promise<void>>
}
if (!g._posteramaJobs) g._posteramaJobs = new Map()
if (!g._posteramaCancelControllers) g._posteramaCancelControllers = new Map()
if (!g._posteramaRunPromises) g._posteramaRunPromises = new Map()
const jobs = g._posteramaJobs
const controllers = g._posteramaCancelControllers
const runPromises = g._posteramaRunPromises

function scheduleJob(id: string, cronExpr: string): void {
  if (jobs.has(id)) {
    jobs.get(id)!.stop()
    jobs.delete(id)
  }
  jobs.set(id, schedule(cronExpr, async () => { await runTask(id) }))
}

export function runTask(id: string): Promise<void> {
  const handler = TASK_HANDLERS[id]
  if (!handler) throw new Error(`Unknown task: ${id}`)

  // If already running, attach to the existing run — prevents duplicate concurrent runs
  // and keeps the re-fired mutation (from usePersistentMutation on refresh) pending
  // until the original task actually finishes.
  const existing = runPromises.get(id)
  if (existing) return existing

  // Mutex group: if another task in the same group is already running, chain this
  // task to run after the blocker resolves. The chained promise is stored in
  // runPromises immediately so concurrent callers deduplicate against it.
  const group = TASK_MUTEX_GROUPS[id]
  if (group) {
    const blockingId = Object.keys(TASK_MUTEX_GROUPS).find(
      (tid) => TASK_MUTEX_GROUPS[tid] === group && tid !== id && runPromises.has(tid)
    )
    if (blockingId) {
      const chained = runPromises.get(blockingId)!.then(() => {
        runPromises.delete(id)
        return runTask(id)
      })
      runPromises.set(id, chained)
      return chained
    }
  }

  const controller = new AbortController()
  controllers.set(id, controller)
  setProgress(id, { current: 0, total: 0 })
  logger.info({ msg: "task_started", taskId: id })

  const promise = (async () => {
    try {
      await handler(controller.signal, (current, total) => setProgress(id, { current, total }))
      clearProgress(id)
      if (!controller.signal.aborted) {
        db.update(scheduledTasks)
          .set({ lastRunAt: Date.now(), lastRunStatus: "success", lastRunError: null })
          .where(eq(scheduledTasks.id, id))
          .run()
        logger.info({ msg: "task_completed", taskId: id })
        if (!QUIET_TASKS.has(id)) recordActivity({ kind: "tasks", summary: `${taskLabel(id)} finished` })
      } else {
        logger.info({ msg: "task_cancelled", taskId: id })
      }
    } catch (err) {
      clearProgress(id)
      if (controller.signal.aborted) {
        logger.info({ msg: "task_cancelled", taskId: id })
        return
      }
      const message = err instanceof Error ? err.message : String(err)
      db.update(scheduledTasks)
        .set({ lastRunAt: Date.now(), lastRunStatus: "error", lastRunError: message })
        .where(eq(scheduledTasks.id, id))
        .run()
      logger.error({ msg: "task_failed", taskId: id, err: message })
      recordActivity({ kind: "tasks", summary: `${taskLabel(id)} failed: ${message}`, level: "error" })
    } finally {
      controllers.delete(id)
      runPromises.delete(id)
    }
  })()

  runPromises.set(id, promise)
  return promise
}

export function isTaskRunning(id: string): boolean {
  return runPromises.has(id)
}

export function cancelTask(id: string): boolean {
  const controller = controllers.get(id)
  if (!controller) return false
  controller.abort()
  return true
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
