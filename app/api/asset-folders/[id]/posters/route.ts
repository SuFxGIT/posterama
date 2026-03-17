export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { readdirSync, existsSync, statSync } from "fs"
import { join } from "path"
import { db, getAssetFolderById } from "@/lib/db"
import { POSTER_FILENAMES } from "@/lib/posters"
import type { PosterItem } from "@/lib/posters"
import { and, eq } from "drizzle-orm"
import { mediaItems, posterMatches } from "@/lib/schema"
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
        let displayTitle: string
        let year: number | null

        if (match) {
          displayTitle = match.mediaTitle
          year = match.year
        } else {
          const parsed = parseDirectoryTitle(e.name)
          if (parsed.strategy === "search") {
            displayTitle = parsed.title
            year = parsed.year
          } else {
            displayTitle = e.name
            year = null
          }
        }

        return {
          dirTitle: e.name,
          displayTitle,
          year,
          isMatched: match != null,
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
