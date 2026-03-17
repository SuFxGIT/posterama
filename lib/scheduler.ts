// lib/scheduler.ts — server-only singleton scheduler
import { schedule, type ScheduledTask } from "node-cron"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { scheduledTasks } from "@/lib/schema"
import { syncAllFolders } from "@/lib/sync"
import { clearThumbnails } from "@/lib/thumbnails"
import { plexRecentlyAddedSync } from "@/lib/plex-watcher"
import { plexCollectionSync } from "@/lib/plex-collection-sync"
import { setProgress, clearProgress } from "@/lib/progress"
import { logger } from "@/lib/logger"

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

export async function runTask(id: string): Promise<void> {
  const handler = TASK_HANDLERS[id]
  if (!handler) throw new Error(`Unknown task: ${id}`)

  // If already running, attach to the existing run — prevents duplicate concurrent runs
  // and keeps the re-fired mutation (from usePersistentMutation on refresh) pending
  // until the original task actually finishes.
  const existing = runPromises.get(id)
  if (existing) return existing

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
