export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { logger } from "@/lib/logger"

type PlexDirectory = {
  key: string
  type: string
  title: string
}

type PlexLibrarySectionsResponse = {
  MediaContainer: {
    Directory: PlexDirectory[]
  }
}

export async function GET() {
  try {
    const settings = getSettings()
    if (!settings?.plexUrl || !settings.plexToken) {
      return NextResponse.json({ error: "Plex not configured" }, { status: 400 })
    }

    const plexUrl = settings.plexUrl.replace(/\/+$/, "")
    const res = await fetch(`${plexUrl}/library/sections`, {
      headers: {
        "X-Plex-Token": settings.plexToken,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10000),
    })

    if (!res.ok) {
      return NextResponse.json(
        { error: `Plex returned HTTP ${res.status}` },
        { status: 502 }
      )
    }

    const data = (await res.json()) as PlexLibrarySectionsResponse
    const directories = data.MediaContainer?.Directory ?? []

    const libraries = directories
      .filter((d) => d.type === "movie" || d.type === "show")
      .map((d) => ({ key: d.key, title: d.title, type: d.type }))

    logger.debug({ msg: "plex_libraries_fetched", count: libraries.length })
    return NextResponse.json(libraries)
  } catch (err) {
    logger.error({ msg: "plex_libraries_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to fetch Plex libraries" }, { status: 500 })
  }
}
