// lib/bulk-render.ts — server-only. Renders a template onto one title without the
// editor: picks the base image and logo automatically.
import { desc, eq, sql } from "drizzle-orm"
import type { AssetFolder, PlexCollection } from "@/lib/schema"
import { collectionMembers, mediaItems, plexCollections } from "@/lib/schema"
import { db, getSettings } from "@/lib/db"
import { findBestCollectionMatch } from "@/lib/tmdb"
import { posterComposite, type ImageSource } from "@/lib/poster-composite"
import { findBasePoster, findOriginalPoster, findOriginalSeasonPoster, findPosterFile, findSeasonFile, seasonFilesOnDisk } from "@/lib/poster-files"
import { resolveRenderContext } from "@/lib/render-context"
import { fetchTmdbImages, type TmdbImagesResponse } from "@/lib/tmdb-images"
import { pickSeasonNumbers } from "@/lib/season-targets"
import { logger } from "@/lib/logger"
import { findCollectionLogo } from "@/lib/collection-logos"

/**
 * "tmdb": the best-voted textless TMDB poster; "current": the clean image behind the
 * current poster (the one it was last saved from), so a new template replaces the old one.
 */
export type StartFrom = "tmdb" | "current"

export type BulkRenderResult = {
  /** What the base image actually was. */
  base: "tmdb" | "current"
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

const normName = (s: string) =>
  s.toLowerCase().replace(/\bcollection\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim()

/**
 * Members whose title carries the collection's name, best logo source first: an exact
 * name ("Alien" → Alien), else titles that start with it, oldest first ("Harry Potter" →
 * Harry Potter and the Philosopher's Stone). A trailing label in brackets is ignored
 * ("101 Dalmatians (Live-Action)" → 101 Dalmatians). When nothing carries the name and
 * the collection is a TMDB franchise ("James Bond", "Jump Street"), every member is a
 * candidate, oldest first. Studio and list collections ("A24", "Top IMDB Movies") have
 * no TMDB collection and match nothing, so they keep their text.
 */
export function logoMemberCandidates<T extends { title: string; year: number | null }>(
  collectionTitle: string,
  members: T[],
  opts: { franchise?: boolean } = {},
): T[] {
  const oldestFirst = (a: T, b: T) => (a.year ?? 9999) - (b.year ?? 9999)
  const full = normName(collectionTitle)
  const bare = normName(collectionTitle.replace(/\s*\([^()]*\)\s*$/, ""))
  for (const name of [...new Set([full, bare])].filter(Boolean)) {
    const exact = members.filter((m) => normName(m.title) === name).sort(oldestFirst)
    const prefixed = members.filter((m) => normName(m.title).startsWith(name + " ")).sort(oldestFirst)
    if (exact.length || prefixed.length) return [...exact, ...prefixed]
  }
  return opts.franchise ? [...members].sort(oldestFirst) : []
}

/** TMDB has no collection logos: borrow one from a member (see logoMemberCandidates). */
async function collectionLogo(collection: PlexCollection, apiKey: string, franchise: boolean): Promise<string | null> {
  const members = db
    .select({
      title: collectionMembers.memberTitle,
      tmdbId: collectionMembers.memberTmdbId,
      mediaType: collectionMembers.memberMediaType,
      year: mediaItems.year,
    })
    .from(collectionMembers)
    .leftJoin(
      mediaItems,
      sql`${mediaItems.tmdbId} = ${collectionMembers.memberTmdbId} AND ${mediaItems.mediaType} = ${collectionMembers.memberMediaType}`,
    )
    .where(eq(collectionMembers.collectionId, collection.id))
    .all()
    .filter((m): m is { title: string; tmdbId: number; mediaType: "movie" | "tv"; year: number | null } =>
      m.tmdbId != null && (m.mediaType === "movie" || m.mediaType === "tv"))
  for (const m of logoMemberCandidates(collection.title, members, { franchise }).slice(0, MEMBER_TRIES)) {
    try {
      const logo = pickImages(await fetchTmdbImages(m.mediaType, m.tmdbId, apiKey)).logo
      if (logo) return logo
    } catch (err) {
      logger.warn({ msg: "bulk_member_logo_failed", title: collection.title, tmdbId: m.tmdbId, err: String(err) })
    }
  }
  return null
}

/** The seasons of a show that bulk apply renders; none for movies and collections. */
export function seasonTargetsFor(folderId: string, dirTitle: string, titleDir: string): number[] {
  const ctx = resolveRenderContext(folderId, dirTitle)
  if (ctx.collection || (ctx.mediaItem && ctx.mediaItem.mediaType !== "tv")) return []
  return pickSeasonNumbers(ctx.mediaItem?.seasons, seasonFilesOnDisk(titleDir), new Date().toISOString().slice(0, 10))
}

/** A season's best textless TMDB poster, or null. */
async function seasonPoster(tvId: number, seasonNumber: number, apiKey: string): Promise<string | null> {
  const res = await fetch(`https://api.themoviedb.org/3/tv/${tvId}/season/${seasonNumber}/images?api_key=${apiKey}&include_image_language=null`)
  if (!res.ok) throw new Error(`TMDB season images HTTP ${res.status}`)
  const data = (await res.json()) as { posters?: { file_path?: string; iso_639_1?: string | null; vote_average?: number }[] }
  const best = (data.posters ?? [])
    .filter((p) => p.iso_639_1 == null && typeof p.file_path === "string" && !p.file_path.toLowerCase().endsWith(".svg"))
    .sort((a, b) => (b.vote_average ?? 0) - (a.vote_average ?? 0))[0]
  return best?.file_path ?? null
}

export async function renderForTitle(opts: {
  folder: AssetFolder
  dirTitle: string
  titleDir: string
  /** "" = no template: the base poster only, without a logo. */
  templateId: string
  startFrom: StartFrom
  withLogo: boolean
  outPath: string
  /** When set, the base image is copied here too (for savePoster's basePath). */
  baseOut?: string
  /** Renders that season's poster instead of the title's. */
  seasonNumber?: number
}): Promise<BulkRenderResult> {
  const { folder, dirTitle, titleDir, templateId, startFrom, outPath, baseOut, seasonNumber } = opts
  // No template has nowhere to put a logo.
  const withLogo = opts.withLogo && !!templateId
  const isSeason = seasonNumber !== undefined
  const ctx = resolveRenderContext(folder.id, dirTitle)
  const apiKey = getSettings()?.tmdbApiKey ?? ""

  // TMDB images: the title's own, or the TMDB collection's (collections have no logos:
  // collectionLogo() borrows a member's).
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
  // A logo file of the collection's own (collection-logos/<title>.png) wins over TMDB's.
  const ownLogo = ctx.collection && withLogo ? findCollectionLogo(ctx.collection.title) : null
  if (apiKey && ctx.collection && withLogo && !ownLogo && !picked.logo) {
    picked.logo = await collectionLogo(ctx.collection, apiKey, collectionTmdbId != null)
  }
  // A season starts from its own textless poster; without one, the show's.
  if (isSeason && apiKey && startFrom === "tmdb" && ctx.match?.mediaType === "tv") {
    try {
      picked.poster = (await seasonPoster(ctx.match.tmdbId, seasonNumber, apiKey)) ?? picked.poster
    } catch (err) {
      logger.warn({ msg: "bulk_season_images_failed", folderId: folder.id, title: dirTitle, seasonNumber, err: String(err) })
    }
  }

  // Base image: textless TMDB poster when asked and available, else the current poster's
  // clean image. Posters saved before bases were kept fall back to the pre-Posterama
  // original, and a poster Posterama never touched is used as it is.
  let image: ImageSource
  let base: BulkRenderResult["base"]
  if (startFrom === "tmdb" && picked.poster) {
    image = { kind: "tmdb", path: picked.poster }
    base = "tmdb"
  } else {
    // A season without a poster of its own starts from the show's.
    const file = (isSeason
      ? findBasePoster(folder.id, dirTitle, seasonNumber) ?? findOriginalSeasonPoster(folder.id, dirTitle, seasonNumber) ?? findSeasonFile(titleDir, seasonNumber)
      : null) ?? findBasePoster(folder.id, dirTitle) ?? findOriginalPoster(folder.id, dirTitle) ?? findPosterFile(titleDir)
    if (!file) throw new BulkSkip(startFrom === "tmdb" ? "No textless TMDB poster and no poster on disk" : "No poster on disk")
    image = { kind: "file", path: file }
    base = "current"
  }

  const logo: ImageSource | undefined = ownLogo
    ? { kind: "file", path: ownLogo }
    : withLogo && picked.logo ? { kind: "tmdb", path: picked.logo } : undefined

  await posterComposite({
    image,
    logo,
    outPath,
    baseOut,
    templateId: templateId || undefined,
    mediaItem: ctx.mediaItem,
    collection: ctx.collection,
    collectionMemberCount: ctx.collectionMemberCount,
    seasonNumber: seasonNumber ?? null,
    fallbackMediaType: folder.type === "collection" ? null : folder.type,
  })
  return { base, logo: !!logo }
}
