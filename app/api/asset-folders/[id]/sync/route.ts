export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getAssetFolderById, getSettings } from "@/lib/db"
import { syncFolder, TmdbConfigError } from "@/lib/sync"
import { logger } from "@/lib/logger"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const { searchParams } = new URL(request.url)
  const force = searchParams.get("force") === "true"

  const folder = getAssetFolderById(id)
  if (!folder) return NextResponse.json({ error: "Not found" }, { status: 404 })

  const settings = getSettings()
  if (!settings?.tmdbApiKey) {
    return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
  }

  try {
    logger.info({ msg: "folder_sync_started", folderId: id, force })
    const result = await syncFolder(id, force)
    logger.info({ msg: "folder_sync_completed", folderId: id, ...result })
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof TmdbConfigError) {
      return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
    }
    logger.error({
      msg: "folder_sync_error",
      folderId: id,
      err: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
