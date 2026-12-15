// app/api/asset-folders/[id]/collections/members/route.ts
// The title folders (in this asset folder) that belong to a Plex collection.
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { and, eq, inArray } from "drizzle-orm"
import { db, getAssetFolderById } from "@/lib/db"
import { collectionMembers, plexCollections, posterMatches } from "@/lib/schema"

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!getAssetFolderById(id)) return new NextResponse(null, { status: 404 })

  const title = new URL(request.url).searchParams.get("title")
  if (!title) return NextResponse.json({ error: "title is required" }, { status: 400 })

  const collection = db
    .select()
    .from(plexCollections)
    .where(and(eq(plexCollections.folderId, id), eq(plexCollections.title, title)))
    .get()
  if (!collection) return NextResponse.json({ error: "Collection not found" }, { status: 404 })

  const memberIds = db
    .select({ tmdbId: collectionMembers.memberTmdbId })
    .from(collectionMembers)
    .where(eq(collectionMembers.collectionId, collection.id))
    .all()
    .map((m) => m.tmdbId)
    .filter((t): t is number => t !== null)

  const dirTitles = memberIds.length === 0 ? [] : db
    .select({ title: posterMatches.title })
    .from(posterMatches)
    .where(and(eq(posterMatches.folderId, id), inArray(posterMatches.tmdbId, memberIds)))
    .all()
    .map((r) => r.title)
    .sort((a, b) => a.localeCompare(b))

  return NextResponse.json({ collection: collection.title, dirTitles })
}
