// lib/bulk-render.ts — server-only. Renders a template onto one title without the
// editor: picks the base image and logo automatically.
import { desc, eq, sql } from "drizzle-orm"
import type { AssetFolder, PlexCollection } from "@/lib/schema"
import { collectionMembers, mediaItems, plexCollections } from "@/lib/schema"
import { db, getSettings } from "@/lib/db"
import { findBestCollectionMatch } from "@/lib/tmdb"
import { posterComposite, type ImageSource } from "@/lib/poster-composite"
import { findOriginalPoster, findPosterFile } from "@/lib/poster-files"
import { resolveRenderContext } from "@/lib/render-context"
import { fetchTmdbImages, type TmdbImagesResponse } from "@/lib/tmdb-images"
import { logger } from "@/lib/logger"

/** "tmdb": the best-voted textless TMDB poster; "original": the poster as it was before Posterama changed it. */
export type StartFrom = "tmdb" | "original"

export type BulkRenderResult = {
  /** What the base image actually was ("original" also covers an untouched current poster). */
  base: "tmdb" | "original"
  logo: boolean
}

export class BulkSkip extends Error {}

/** Best textless poster, and the best English logo (else a language-less one). */
export function pickImages(images: TmdbImagesResponse): { poster: string | null; logo: string | null } {
  const poster = images.posters.find((i) => i.isoLang === null)?.filePath ?? null
  const logo = (images.logos.find((i) => i.isoLang === "en") ?? images.logos.find((i) => i.isoLang === null))?.filePath ?? null
  return { poster, logo }
}

/** How many of a collection's most popular members to try for a textless poster. */
const MEMBER_TRIES = 3

/** Links an unlinked collection to its TMDB collection by name; returns the TMDB id or null. */
async function linkCollection(collection: PlexCollection, apiKey: string): Promise<number | null> {
  const found = await findBestCollectionMatch(collection.title, apiKey)
  if (!found) return null
  db.update(plexCollections)
    .set({ tmdbId: found.tmdbId, tmdbPosterPath: found.tmdbPosterPath, matchedAt: Date.now() })
    .where(eq(plexCollections.id, collection.id))
    .run()
  logger.info({ msg: "collection_tmdb_enriched", folderId: collection.folderId, title: collection.title, tmdbId: found.tmdbId })
  return found.tmdbId
}

/** A textless poster from one of the collection's most popular members, for collections TMDB doesn't have. */
async function memberPoster(collection: PlexCollection, apiKey: string): Promise<string | null> {
  const members = db
    .select({ tmdbId: collectionMembers.memberTmdbId, mediaType: collectionMembers.memberMediaType })
    .from(collectionMembers)
    .leftJoin(
      mediaItems,
      sql`${mediaItems.tmdbId} = ${collectionMembers.memberTmdbId} AND ${mediaItems.mediaType} = ${collectionMembers.memberMediaType}`,
    )
    .where(eq(collectionMembers.collectionId, collection.id))
    .orderBy(desc(sql`COALESCE(${mediaItems.popularity}, 0)`))
    .all()
    .filter((m): m is { tmdbId: number; mediaType: "movie" | "tv" } =>
      m.tmdbId != null && (m.mediaType === "movie" || m.mediaType === "tv"))
    .slice(0, MEMBER_TRIES)
  for (const m of members) {
    try {
      const poster = pickImages(await fetchTmdbImages(m.mediaType, m.tmdbId, apiKey)).poster
      if (poster) return poster
    } catch (err) {
      logger.warn({ msg: "bulk_member_images_failed", title: collection.title, tmdbId: m.tmdbId, err: String(err) })
    }
  }
  return null
}

export async function renderForTitle(opts: {
  folder: AssetFolder
  dirTitle: string
  titleDir: string
  templateId: string
  startFrom: StartFrom
  withLogo: boolean
  outPath: string
}): Promise<BulkRenderResult> {
  const { folder, dirTitle, titleDir, templateId, startFrom, withLogo, outPath } = opts
  const ctx = resolveRenderContext(folder.id, dirTitle)
  const apiKey = getSettings()?.tmdbApiKey ?? ""

  // TMDB images: the title's own, or the TMDB collection's (collections have no logos).
  // An unlinked collection is looked up by name first.
  let images: TmdbImagesResponse | null = null
  let collectionTmdbId = ctx.collection?.tmdbId ?? null
  if (apiKey && ctx.collection && collectionTmdbId == null && startFrom === "tmdb") {
    collectionTmdbId = await linkCollection(ctx.collection, apiKey)
  }
  const tmdbTarget = ctx.match
    ? { kind: ctx.match.mediaType, id: ctx.match.tmdbId }
    : collectionTmdbId != null
      ? { kind: "collection" as const, id: collectionTmdbId }
      : null
  if (apiKey && tmdbTarget && (startFrom === "tmdb" || withLogo)) {
    try {
      images = await fetchTmdbImages(tmdbTarget.kind, tmdbTarget.id, apiKey)
    } catch (err) {
      logger.warn({ msg: "bulk_tmdb_images_failed", folderId: folder.id, title: dirTitle, err: String(err) })
    }
  }
  const picked = images ? pickImages(images) : { poster: null, logo: null }
  if (apiKey && ctx.collection && startFrom === "tmdb" && !picked.poster) {
    picked.poster = await memberPoster(ctx.collection, apiKey)
  }

  // Base image: textless TMDB poster when asked and available, else the original poster
  let image: ImageSource
  let base: BulkRenderResult["base"]
  if (startFrom === "tmdb" && picked.poster) {
    image = { kind: "tmdb", path: picked.poster }
    base = "tmdb"
  } else {
    const file = findOriginalPoster(folder.id, dirTitle) ?? findPosterFile(titleDir)
    if (!file) throw new BulkSkip(startFrom === "tmdb" ? "No textless TMDB poster and no poster on disk" : "No poster on disk")
    image = { kind: "file", path: file }
    base = "original"
  }

  const logo: ImageSource | undefined = withLogo && picked.logo ? { kind: "tmdb", path: picked.logo } : undefined

  await posterComposite({
    image,
    logo,
    outPath,
    templateId,
    mediaItem: ctx.mediaItem,
    collection: ctx.collection,
    collectionMemberCount: ctx.collectionMemberCount,
    fallbackMediaType: folder.type === "collection" ? null : folder.type,
  })
  return { base, logo: !!logo }
}
