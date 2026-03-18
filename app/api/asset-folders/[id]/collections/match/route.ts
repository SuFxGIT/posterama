export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { nanoid } from "nanoid"
import { eq, sql } from "drizzle-orm"
import { db, getAssetFolderById, getSettings } from "@/lib/db"
import { plexCollections, collectionMembers } from "@/lib/schema"
import { matchCollectionSchema } from "@/lib/validators"
import { sanitizeDirName } from "@/lib/plex-collection-sync"
import { fetchPlexCollectionMembers } from "@/lib/plex"
import { logger } from "@/lib/logger"
import { refreshFolderStats } from "@/lib/folder-stats"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const folder = getAssetFolderById(id)
    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const body: unknown = await request.json()
    const parsed = matchCollectionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }

    const sanitizedTitle = sanitizeDirName(parsed.data.dirTitle)

    // Fetch members before DB transaction (async network call must be outside synchronous transaction)
    let members: { dirName: string }[] = []
    if (parsed.data.plexRatingKey) {
      const settings = getSettings()
      if (!settings?.plexUrl || !settings?.plexToken) {
        return NextResponse.json({ error: "Plex is not configured" }, { status: 422 })
      }
      members = await fetchPlexCollectionMembers(
        settings.plexUrl,
        settings.plexToken,
        parsed.data.plexRatingKey
      )
    }

    db.transaction((tx) => {
      const row = tx
        .insert(plexCollections)
        .values({
          id: nanoid(),
          folderId: id,
          title: sanitizedTitle,
          plexRatingKey: parsed.data.plexRatingKey,
          tmdbId: parsed.data.tmdbId,
          tmdbPosterPath: parsed.data.tmdbPosterPath,
        })
        .onConflictDoUpdate({
          target: [plexCollections.folderId, plexCollections.title],
          set: {
            plexRatingKey: parsed.data.plexRatingKey,
            tmdbId: parsed.data.tmdbId,
            tmdbPosterPath: parsed.data.tmdbPosterPath,
            matchedAt: sql`(unixepoch() * 1000)`,
          },
        })
        .returning({ id: plexCollections.id })
        .get()

      if (!row) throw new Error("upsert returned no row")

      tx.delete(collectionMembers).where(eq(collectionMembers.collectionId, row.id)).run()

      for (const { dirName } of members) {
        tx.insert(collectionMembers)
          .values({ collectionId: row.id, memberTitle: dirName })
          .run()
      }
    })

    logger.info({ msg: "collection_matched", folderId: id, dirTitle: parsed.data.dirTitle, plexRatingKey: parsed.data.plexRatingKey, tmdbId: parsed.data.tmdbId })
    refreshFolderStats(id)
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    logger.error({ msg: "collection_match_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
