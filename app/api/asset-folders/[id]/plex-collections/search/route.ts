export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getAssetFolderById, getSettings } from "@/lib/db"
import { parsePlexKeys } from "@/lib/schema"
import { fetchPlexCollections } from "@/lib/plex"
import { logger } from "@/lib/logger"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const { searchParams } = new URL(request.url)
    const q = (searchParams.get("q") ?? "").trim().toLowerCase()

    if (!q) {
      return NextResponse.json([])
    }

    const folder = getAssetFolderById(id)
    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const settings = getSettings()
    const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)

    if (!settings?.plexUrl || !settings?.plexToken || !libraryKeys.length) {
      return NextResponse.json([])
    }

    const allCollections = (
      await Promise.all(
        libraryKeys.map((key) =>
          fetchPlexCollections(settings.plexUrl!, settings.plexToken!, key)
        )
      )
    ).flat()

    const filtered = allCollections.filter((c) =>
      c.title.toLowerCase().includes(q)
    )

    return NextResponse.json(filtered)
  } catch (err) {
    logger.error({ msg: "plex_collections_search_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
