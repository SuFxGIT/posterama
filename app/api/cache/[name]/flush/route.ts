export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { cacheFlush, CACHE_REGISTRY } from "@/lib/cache"
import { logger } from "@/lib/logger"

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ name: string }> }
) {
  try {
    const { name } = await params
    if (!CACHE_REGISTRY[name]) {
      return NextResponse.json({ error: "Unknown cache" }, { status: 404 })
    }
    const flushed = cacheFlush(name)
    logger.info({ msg: "cache_flushed", cacheName: name, flushed })
    return NextResponse.json({ flushed })
  } catch (err) {
    logger.error({
      msg: "cache_flush_failed",
      err: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
