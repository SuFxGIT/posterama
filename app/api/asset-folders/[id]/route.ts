export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { assetFolders } from "@/lib/schema"
import { updateAssetFolderSchema } from "@/lib/validators"
import { logger } from "@/lib/logger"

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const body: unknown = await request.json()
    const parsed = updateAssetFolderSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }

    const { plexLibraryKeys, ...rest } = parsed.data

    const [folder] = db
      .update(assetFolders)
      .set({
        ...rest,
        ...(plexLibraryKeys !== undefined
          ? { plexLibraryKeys: JSON.stringify(plexLibraryKeys) }
          : {}),
        updatedAt: Date.now(),
      })
      .where(eq(assetFolders.id, id))
      .returning()
      .all()

    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    logger.info({ msg: "asset_folder_updated", id })
    return NextResponse.json(folder)
  } catch (err) {
    logger.error({ msg: "asset_folder_update_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to update asset folder" }, { status: 500 })
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const [folder] = db
      .delete(assetFolders)
      .where(eq(assetFolders.id, id))
      .returning()
      .all()

    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    logger.info({ msg: "asset_folder_deleted", id })
    return NextResponse.json({ success: true })
  } catch (err) {
    logger.error({ msg: "asset_folder_delete_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to delete asset folder" }, { status: 500 })
  }
}
