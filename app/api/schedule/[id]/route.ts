export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { scheduledTasks } from "@/lib/schema"
import { patchScheduledTaskSchema } from "@/lib/validators"
import { rescheduleTask, isTaskRunning } from "@/lib/scheduler"
import { getProgress } from "@/lib/progress"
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
    if (parsed.data.runAfterLibrarySync !== undefined)
      update.runAfterLibrarySync = parsed.data.runAfterLibrarySync ? 1 : 0

    db.update(scheduledTasks).set(update).where(eq(scheduledTasks.id, id)).run()
    rescheduleTask(id)

    const row = db.select().from(scheduledTasks).where(eq(scheduledTasks.id, id)).get()
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const result: ScheduledTaskResponse = {
      ...row,
      nextRun: computeNextRun(row.enabled, row.cronExpr),
      running: isTaskRunning(id),
      progress: isTaskRunning(id) ? getProgress(id) : null,
    }
    logger.info({ msg: "schedule_updated", taskId: id, enabled: row.enabled, cronExpr: row.cronExpr })
    return NextResponse.json(result)
  } catch (err) {
    logger.error({ msg: "schedule_patch_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
