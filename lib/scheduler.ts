// lib/scheduler.ts — server-only singleton scheduler
import { schedule, type ScheduledTask } from "node-cron"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { scheduledTasks } from "@/lib/schema"
import { syncAllFolders } from "@/lib/sync"
import { clearThumbnails } from "@/lib/thumbnails"
import { setProgress, clearProgress } from "@/lib/progress"
import { logger } from "@/lib/logger"

// Task registry — add new tasks here only
const TASK_HANDLERS: Record<
  string,
  (onProgress: (current: number, total: number) => void) => Promise<void>
> = {
  "library-sync":     (onP) => syncAllFolders(false, onP).then(() => undefined),
  "library-resync":   (onP) => syncAllFolders(true,  onP).then(() => undefined),
  "clear-thumbnails": (onP) => clearThumbnails(onP).then(() => undefined),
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
