export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { mkdir } from "fs/promises"
import { join } from "path"
import { nanoid } from "nanoid"
import { db } from "@/lib/db"
import { assetFolders } from "@/lib/schema"
import { createAssetFolderSchema } from "@/lib/validators"
import { ASSETS_ROOT } from "@/lib/constants"

export async function GET() {
  try {
    const folders = db.select().from(assetFolders).all()
    return NextResponse.json(folders)
  } catch {
    return NextResponse.json({ error: "Failed to fetch asset folders" }, { status: 500 })
  }
}

export async function POST(request: Request) {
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

    return NextResponse.json(folder, { status: 201 })
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create asset folder"
    if (message.includes("UNIQUE")) {
      return NextResponse.json({ error: "A folder with that path already exists" }, { status: 409 })
    }
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
