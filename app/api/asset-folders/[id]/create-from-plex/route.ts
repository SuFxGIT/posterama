export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { join } from "path"
import { mkdir } from "fs/promises"
import { getAssetFolderById, getSettings } from "@/lib/db"
import { parsePlexKeys } from "@/lib/schema"
import { fetchPagedItems } from "@/lib/plex"
import { logger } from "@/lib/logger"
import { refreshFolderStats } from "@/lib/folder-stats"

const PAGE_SIZE = 200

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

    const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
    if (libraryKeys.length === 0) {
      return NextResponse.json({ error: "No Plex libraries assigned" }, { status: 400 })
    }

    const settings = getSettings()
    if (!settings?.plexUrl || !settings.plexToken) {
      return NextResponse.json({ error: "Plex not configured" }, { status: 400 })
    }

    logger.info({ msg: "plex_create_started", folderId: id })

    const baseUrl = settings.plexUrl.replace(/\/+$/, "")
    const allNames: string[] = []

    for (const key of libraryKeys) {
      let offset = 0
      let total = Infinity

      while (offset < total) {
        const { items, total: t } = await fetchPagedItems(baseUrl, settings.plexToken, key, offset, PAGE_SIZE, folder.type)
        total = t
        for (const { dirName } of items) allNames.push(dirName)
        offset += items.length
        if (items.length === 0) break
      }
    }

    // Deduplicate
    const uniqueNames = [...new Set(allNames)]

    let created = 0
    let skipped = 0

    for (const name of uniqueNames) {
      const dirPath = join(folder.path, name)
      try {
        await mkdir(dirPath, { recursive: false })
        created++
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code === "EEXIST") {
          skipped++
        } else {
          throw err
        }
      }
    }

    logger.info({ msg: "plex_create_completed", folderId: id, created, skipped })
    refreshFolderStats(id)
    return NextResponse.json({ created, skipped })
  } catch (err) {
    logger.error({ msg: "plex_create_failed", folderId: id, err: err instanceof Error ? err.message : String(err) })
    const message = err instanceof Error ? err.message : "Failed to create folders"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
