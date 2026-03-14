export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { syncAllFolders, TmdbConfigError } from "@/lib/sync"
import { logger } from "@/lib/logger"

export async function POST(request: Request) {
  const { searchParams } = new URL(request.url)
  const force = searchParams.get("force") === "true"

  const settings = getSettings()
  if (!settings?.tmdbApiKey) {
    return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
  }

  try {
    logger.info({ msg: "global_sync_started", force })
    const result = await syncAllFolders(force)
    logger.info({ msg: "global_sync_completed", ...result })
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof TmdbConfigError) {
      return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
    }
    logger.error({
      msg: "global_sync_error",
      err: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
