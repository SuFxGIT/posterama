export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { readdirSync, existsSync, rmSync } from "fs"
import { join } from "path"
import { getAssetFolderById } from "@/lib/db"
import { POSTER_FILENAMES } from "@/lib/posters"

export async function POST(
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
    const emptyDirs = entries
      .filter((e) => e.isDirectory())
      .filter((e) => !POSTER_FILENAMES.some((name) => existsSync(join(folder.path, e.name, name))))

    for (const e of emptyDirs) {
      rmSync(join(folder.path, e.name), { recursive: true, force: true })
    }

    return NextResponse.json({ deleted: emptyDirs.length })
  } catch {
    return NextResponse.json({ error: "Failed to clean empty folders" }, { status: 500 })
  }
}
