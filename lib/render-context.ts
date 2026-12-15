// lib/render-context.ts — server-only. The DB data a template renders with for one title.
import { and, eq, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { collectionMembers, mediaItems, plexCollections, posterMatches } from "@/lib/schema"
import type { MediaItem, PlexCollection, PosterMatch } from "@/lib/schema"

export type RenderContext = {
  match: PosterMatch | null
  mediaItem: MediaItem | null
  collection: PlexCollection | null
  collectionMemberCount: number | null
}

/** Matched title → its media item; otherwise a Plex collection with that folder name, if any. */
export function resolveRenderContext(folderId: string, title: string): RenderContext {
  const match = db
    .select()
    .from(posterMatches)
    .where(and(eq(posterMatches.folderId, folderId), eq(posterMatches.title, title)))
    .get() ?? null

  if (match) {
    const mediaItem = db
      .select()
      .from(mediaItems)
      .where(and(eq(mediaItems.tmdbId, match.tmdbId), eq(mediaItems.mediaType, match.mediaType)))
      .get() ?? null
    return { match, mediaItem, collection: null, collectionMemberCount: null }
  }

  const collection = db
    .select()
    .from(plexCollections)
    .where(and(eq(plexCollections.folderId, folderId), eq(plexCollections.title, title)))
    .get() ?? null
  const collectionMemberCount = collection
    ? db
        .select({ count: sql<number>`COUNT(*)` })
        .from(collectionMembers)
        .where(eq(collectionMembers.collectionId, collection.id))
        .get()?.count ?? null
    : null
  return { match: null, mediaItem: null, collection, collectionMemberCount }
}
