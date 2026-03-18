export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { db, getAssetFolderById } from "@/lib/db"
import { plexCollections } from "@/lib/schema"
import { logger } from "@/lib/logger"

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

    const rows = db
      .select({
        title: plexCollections.title,
        plexRatingKey: plexCollections.plexRatingKey,
        tmdbId: plexCollections.tmdbId,
        tmdbPosterPath: plexCollections.tmdbPosterPath,
      })
      .from(plexCollections)
      .where(eq(plexCollections.folderId, id))
      .all()

    const result = Object.fromEntries(
      rows.map((r) => [
        r.title,
        {
          plexRatingKey: r.plexRatingKey,
          tmdbId: r.tmdbId,
          tmdbPosterPath: r.tmdbPosterPath,
        },
      ])
    )

    return NextResponse.json(result)
  } catch (err) {
    logger.error({ msg: "collections_get_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
