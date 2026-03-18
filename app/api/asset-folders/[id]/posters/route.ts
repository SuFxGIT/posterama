export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { readdirSync, existsSync, statSync } from "fs"
import { join } from "path"
import { and, eq } from "drizzle-orm"
import { db, getAssetFolderById } from "@/lib/db"
import { POSTER_FILENAMES } from "@/lib/posters"
import type { PosterItem } from "@/lib/posters"
import { mediaItems, posterMatches, plexCollections } from "@/lib/schema"
import { parseDirectoryTitle } from "@/lib/utils"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const folder = getAssetFolderById(id)

    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const entries = readdirSync(folder.path, { withFileTypes: true })

    const matchRows = db
      .select({
        dirTitle: posterMatches.title,
        mediaTitle: mediaItems.title,
        year: mediaItems.year,
      })
      .from(posterMatches)
      .innerJoin(
        mediaItems,
        and(
          eq(posterMatches.tmdbId, mediaItems.tmdbId),
          eq(posterMatches.mediaType, mediaItems.mediaType)
        )
      )
      .where(eq(posterMatches.folderId, id))
      .all()

    const matchMap = new Map(matchRows.map((r) => [r.dirTitle, r]))

    const collectionRows = db
      .select({ title: plexCollections.title })
      .from(plexCollections)
      .where(eq(plexCollections.folderId, id))
      .all()

    const collectionSet = new Set(collectionRows.map((r) => r.title))

    const posters: PosterItem[] = entries
      .filter((e) => e.isDirectory())
      .map((e) => {
        const posterFile = POSTER_FILENAMES.find((name) =>
          existsSync(join(folder.path, e.name, name))
        )
        const mtime = posterFile
          ? statSync(join(folder.path, e.name, posterFile)).mtimeMs
          : statSync(join(folder.path, e.name)).mtimeMs

        const match = matchMap.get(e.name)
        const isPlexCollection = collectionSet.has(e.name)
        const parsed = parseDirectoryTitle(e.name)
        const isCollection = isPlexCollection || parsed.strategy === "none"
        let displayTitle: string
        let year: number | null
        let isMatched: boolean

        if (isPlexCollection) {
          displayTitle = e.name
          year = null
          isMatched = true
        } else if (match) {
          displayTitle = match.mediaTitle
          year = match.year
          isMatched = true
        } else {
          displayTitle = parsed.strategy === "search" ? parsed.title : e.name
          year = parsed.strategy === "search" ? parsed.year : null
          isMatched = false
        }

        return {
          dirTitle: e.name,
          displayTitle,
          year,
          isMatched,
          isCollection,
          thumbUrl: `/api/asset-folders/${id}/thumb/${encodeURIComponent(e.name)}?v=${mtime}`,
          hasPoster: !!posterFile,
          modifiedAt: mtime,
        } satisfies PosterItem
      })
      .sort((a, b) => a.dirTitle.localeCompare(b.dirTitle))

    return NextResponse.json(posters)
  } catch {
    return NextResponse.json({ error: "Failed to list posters" }, { status: 500 })
  }
}
