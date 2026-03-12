export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { readdirSync, existsSync, statSync } from "fs"
import { join } from "path"
import { getAssetFolderById } from "@/lib/db"
import { POSTER_FILENAMES } from "@/lib/posters"
import type { PosterItem } from "@/lib/posters"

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
    const posters: PosterItem[] = entries
      .filter((e) => e.isDirectory())
      .map((e) => {
        const posterFile = POSTER_FILENAMES.find((name) => existsSync(join(folder.path, e.name, name)))
        const mtime = posterFile
            ? statSync(join(folder.path, e.name, posterFile)).mtimeMs
            : statSync(join(folder.path, e.name)).mtimeMs
        return {
          title: e.name,
          thumbUrl: `/api/asset-folders/${id}/thumb/${encodeURIComponent(e.name)}?v=${mtime}`,
          hasPoster: !!posterFile,
          modifiedAt: mtime,
        }
      })
      .sort((a, b) => a.title.localeCompare(b.title))

    return NextResponse.json(posters)
  } catch {
    return NextResponse.json({ error: "Failed to list posters" }, { status: 500 })
  }
}
