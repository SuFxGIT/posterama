export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { readdirSync, existsSync } from "fs"
import { join } from "path"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { assetFolders } from "@/lib/schema"
import type { PosterItem } from "@/lib/posters"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const folder = db.select().from(assetFolders).where(eq(assetFolders.id, id)).get()

    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const entries = readdirSync(folder.path, { withFileTypes: true })
    const posters: PosterItem[] = entries
      .filter((e) => {
        try {
          return e.isDirectory() && existsSync(join(folder.path, e.name, "poster.png"))
        } catch {
          return false
        }
      })
      .map((e) => ({
        title: e.name,
        thumbUrl: `/api/asset-folders/${id}/thumb/${encodeURIComponent(e.name)}`,
      }))
      .sort((a, b) => a.title.localeCompare(b.title))

    return NextResponse.json(posters)
  } catch {
    return NextResponse.json({ error: "Failed to list posters" }, { status: 500 })
  }
}
