export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { getAssetFolderById, getSettings } from "@/lib/db"
import { parsePlexKeys } from "@/lib/schema"
import { logger } from "@/lib/logger"
import { refreshFolderStats } from "@/lib/folder-stats"
import { recordActivity } from "@/lib/activity"
import { createMissingFolders } from "@/lib/housekeeping"

/**
 * Creates an empty asset folder for every Plex title and collection that has none,
 * named the way Kometa reads them (a title after its media folder, a collection after
 * its folder-safe name). A title that already has a folder, even under a look-alike
 * name, gets no second one.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    const folder = getAssetFolderById(id)
    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }
    if (folder.type === "collection") {
      return NextResponse.json({ error: "Not supported for collection folders" }, { status: 400 })
    }
    if (parsePlexKeys(folder.plexLibraryKeys).length === 0) {
      return NextResponse.json({ error: "No Plex libraries assigned" }, { status: 400 })
    }
    const settings = getSettings()
    if (!settings?.plexUrl || !settings.plexToken) {
      return NextResponse.json({ error: "Plex not configured" }, { status: 400 })
    }

    logger.info({ msg: "plex_create_started", folderId: id })
    const { created, skipped } = await createMissingFolders(folder)
    logger.info({ msg: "plex_create_completed", folderId: id, created: created.length, skipped })
    if (created.length) {
      recordActivity({
        kind: "housekeeping",
        summary: `Created ${created.length} missing asset folder${created.length === 1 ? "" : "s"} in ${folder.label}`,
        items: created.map((title) => ({ title, result: "created" as const })),
        trigger: "Create from Plex",
      })
    }
    refreshFolderStats(id)
    return NextResponse.json({ created: created.length, skipped })
  } catch (err) {
    logger.error({ msg: "plex_create_failed", folderId: id, err: err instanceof Error ? err.message : String(err) })
    const message = err instanceof Error ? err.message : "Failed to create folders"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
