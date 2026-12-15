export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { readdir, stat } from "fs/promises"
import { join } from "path"
import { and, eq } from "drizzle-orm"
import { db, getAssetFolderById } from "@/lib/db"
import { POSTER_FILENAMES } from "@/lib/posters"
import type { PosterItem } from "@/lib/posters"
import { mediaItems, posterMatches, plexCollections } from "@/lib/schema"
import { parseDirectoryTitle } from "@/lib/utils"
import { titlesWithOriginal } from "@/lib/poster-files"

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

    const entries = await readdir(folder.path, { withFileTypes: true })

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
    const originals = titlesWithOriginal(id)

    const posters = (
      await Promise.all(
        entries
          .filter((e) => e.isDirectory())
          .map(async (e): Promise<PosterItem | null> => {
            const dirPath = join(folder.path, e.name)

            // 1 readdir (names only) — find poster file in-memory
            let files: string[] = []
            try {
              files = await readdir(dirPath)
            } catch {
              return null // directory vanished between outer readdir and now
            }
            const posterFile = POSTER_FILENAMES.find((n) => files.includes(n))

            // 1 stat for mtime — on poster file if present, directory otherwise
            const statTarget = posterFile ? join(dirPath, posterFile) : dirPath
            let mtime: number
            try {
              mtime = (await stat(statTarget)).mtimeMs
            } catch {
              return null // file/dir vanished between readdir and stat
            }

            const match = matchMap.get(e.name)
            const isPlexCollection = collectionSet.has(e.name)
            const parsed = parseDirectoryTitle(e.name)
            const isCollection = folder.type === "collection" || isPlexCollection || parsed.strategy === "none"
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
              hasOriginal: originals.has(e.name),
              modifiedAt: mtime,
            } satisfies PosterItem
          })
      )
    ).filter((p): p is PosterItem => p !== null)
      .sort((a, b) => a.dirTitle.localeCompare(b.dirTitle))

    return NextResponse.json(posters)
  } catch {
    return NextResponse.json({ error: "Failed to list posters" }, { status: 500 })
  }
}
