export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { clearThumbnails } from "@/lib/thumbnails"
import { logger } from "@/lib/logger"

export async function POST() {
  try {
    const result = await clearThumbnails()
    logger.info({ msg: "cache_cleared", deleted: result.deleted })
    return NextResponse.json(result)
  } catch (err) {
    logger.error({ msg: "cache_clear_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to clear cache" }, { status: 500 })
  }
}
