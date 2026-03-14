export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { mkdir, rm } from "fs/promises"
import { join } from "path"
import { nanoid } from "nanoid"
import { db } from "@/lib/db"
import { assetFolders } from "@/lib/schema"
import { createAssetFolderSchema } from "@/lib/validators"
import { ASSETS_ROOT } from "@/lib/constants"
import { logger } from "@/lib/logger"

export async function GET() {
  try {
    const folders = db.select().from(assetFolders).all()
    return NextResponse.json(folders)
  } catch {
    return NextResponse.json({ error: "Failed to fetch asset folders" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  let createdDir: string | null = null
  try {
    const body: unknown = await request.json()
    const parsed = createAssetFolderSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }

    const { label, type, path, plexLibraryKeys, createDir } = parsed.data
    let folderPath = path

    if (createDir) {
      if (path.includes("/") || path.includes("\\") || path.includes("\0")) {
        return NextResponse.json({ error: "Invalid folder name" }, { status: 400 })
      }
      folderPath = join(ASSETS_ROOT, path)
      try {
        await mkdir(folderPath, { recursive: false })
        createdDir = folderPath
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code === "EEXIST") {
          return NextResponse.json(
            { error: "A folder with that name already exists — select it from the list" },
            { status: 409 }
          )
        }
        throw err
      }
    }

    const now = Date.now()

    const [folder] = db
      .insert(assetFolders)
      .values({
        id: nanoid(),
        label,
        type,
        path: folderPath,
        plexLibraryKeys: plexLibraryKeys ? JSON.stringify(plexLibraryKeys) : null,
        createdAt: now,
        updatedAt: now,
      })
      .returning()
      .all()

    logger.info({ msg: "asset_folder_created", id: folder.id, label: folder.label, path: folder.path })
    return NextResponse.json(folder, { status: 201 })
  } catch (err) {
    logger.error({ msg: "asset_folder_create_failed", err: err instanceof Error ? err.message : String(err) })
    // Roll back the directory if the DB insert failed
    if (createdDir) await rm(createdDir, { recursive: true, force: true }).catch(() => {})
    const message = err instanceof Error ? err.message : "Failed to create asset folder"
    if (message.includes("UNIQUE")) {
      return NextResponse.json({ error: "A folder with that path already exists" }, { status: 409 })
    }
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
