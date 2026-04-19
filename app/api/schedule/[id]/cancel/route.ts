export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { cancelTask } from "@/lib/scheduler"
import { logger } from "@/lib/logger"

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const cancelled = cancelTask(id)
    logger.info({ msg: "schedule_cancel_ok", taskId: id, cancelled })
    return NextResponse.json({ cancelled })
  } catch (err) {
    logger.error({ msg: "schedule_cancel_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
