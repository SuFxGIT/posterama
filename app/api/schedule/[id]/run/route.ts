export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { scheduledTasks } from "@/lib/schema"
import { runTask, isTaskRunning } from "@/lib/scheduler"
import { getProgress } from "@/lib/progress"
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
    logger.info({ msg: "schedule_run_ok", taskId: id })

    const row = db.select().from(scheduledTasks).where(eq(scheduledTasks.id, id)).get()!
    const result: ScheduledTaskResponse = {
      ...row,
      nextRun: computeNextRun(row.enabled, row.cronExpr),
      running: isTaskRunning(id),
      progress: isTaskRunning(id) ? getProgress(id) : null,
    }
    return NextResponse.json(result)
  } catch (err) {
    logger.error({ msg: "schedule_run_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
