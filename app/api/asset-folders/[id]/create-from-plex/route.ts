export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { basename, dirname, join } from "path"
import { mkdir } from "fs/promises"
import { getAssetFolderById, getSettings } from "@/lib/db"
import { parsePlexKeys } from "@/lib/schema"
import { logger } from "@/lib/logger"

type PlexMetadata = {
  Media?: Array<{
    Part?: Array<{
      file?: string
    }>
  }>
}

type PlexAllResponse = {
  MediaContainer: {
    totalSize: number
    Metadata?: PlexMetadata[]
  }
}

const PAGE_SIZE = 200

async function fetchAllItems(
  baseUrl: string,
  token: string,
  libraryKey: string
): Promise<string[]> {
  const names: string[] = []
  let offset = 0
  let total = Infinity

  while (offset < total) {
    const url = new URL(`${baseUrl}/library/sections/${libraryKey}/all`)
    url.searchParams.set("X-Plex-Container-Start", String(offset))
    url.searchParams.set("X-Plex-Container-Size", String(PAGE_SIZE))

    const res = await fetch(url.toString(), {
      headers: {
        "X-Plex-Token": token,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(30000),
    })

    if (!res.ok) {
      throw new Error(`Plex returned HTTP ${res.status} for library ${libraryKey}`)
    }

    const data = (await res.json()) as PlexAllResponse
    total = data.MediaContainer.totalSize
    const items = data.MediaContainer.Metadata ?? []

    for (const item of items) {
      const file = item.Media?.[0]?.Part?.[0]?.file
      if (!file) continue
      names.push(basename(dirname(file)))
    }

    offset += items.length
    // Guard against infinite loop if Plex returns empty page unexpectedly
    if (items.length === 0) break
  }

  return names
}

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

    const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
    if (libraryKeys.length === 0) {
      return NextResponse.json({ error: "No Plex libraries assigned" }, { status: 400 })
    }

    const settings = getSettings()
    if (!settings?.plexUrl || !settings.plexToken) {
      return NextResponse.json({ error: "Plex not configured" }, { status: 400 })
    }

    logger.info({ msg: "plex_sync_started", folderId: id })

    // Collect all names from all assigned libraries
    const allNames: string[] = []
    for (const key of libraryKeys) {
      const names = await fetchAllItems(settings.plexUrl.replace(/\/+$/, ""), settings.plexToken, key)
      allNames.push(...names)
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

    logger.info({ msg: "plex_sync_completed", folderId: id, created, skipped })
    return NextResponse.json({ created, skipped })
  } catch (err) {
    logger.error({ msg: "plex_sync_failed", folderId: id, err: err instanceof Error ? err.message : String(err) })
    const message = err instanceof Error ? err.message : "Failed to create folders"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
