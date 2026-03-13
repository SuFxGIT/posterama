export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { nanoid } from "nanoid"
import { db } from "@/lib/db"
import { assetFolders } from "@/lib/schema"
import { createAssetFolderSchema } from "@/lib/validators"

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

    const { label, type, path, plexLibraryKeys } = parsed.data
    const now = Date.now()

    const [folder] = db
      .insert(assetFolders)
      .values({
        id: nanoid(),
        label,
        type,
        path,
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
