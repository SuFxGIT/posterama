export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { scheduledTasks } from "@/lib/schema"
import { computeNextRun } from "@/lib/schedule-presets"
import { isTaskRunning } from "@/lib/scheduler"
import { getProgress } from "@/lib/progress"
import { logger } from "@/lib/logger"

export type ScheduledTaskResponse = {
  id: string
  label: string
  enabled: number
  cronExpr: string
  lastRunAt: number | null
  lastRunStatus: string | null
  lastRunError: string | null
  runAfterLibrarySync: number
  nextRun: string | null
  running: boolean
  progress: { current: number; total: number } | null
}

export async function GET() {
  try {
    const rows = db.select().from(scheduledTasks).all()
    const result: ScheduledTaskResponse[] = rows.map((row) => ({
      ...row,
      nextRun: computeNextRun(row.enabled, row.cronExpr),
      running: isTaskRunning(row.id),
      progress: isTaskRunning(row.id) ? getProgress(row.id) : null,
    }))
    return NextResponse.json(result)
  } catch (err) {
    logger.error({ msg: "schedule_get_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
