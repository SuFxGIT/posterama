export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { and, asc, eq } from "drizzle-orm"
import { db, getAssetFolderById, getSettings } from "@/lib/db"
import { collectionMembers, mediaItems, plexCollections, posterMatches, seasonPosterStates } from "@/lib/schema"
import { getCollectionDetails } from "@/lib/tmdb"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { logger } from "@/lib/logger"
import { SEASON_FILE_RE } from "@/lib/posters"
import { readdirSync } from "fs"
import { findCollectionLogo } from "@/lib/collection-logos"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; title: string }> }
) {
  try {
    const { id, title } = await params

    const folder = getAssetFolderById(id)
    if (!folder) return new NextResponse(null, { status: 404 })

    const sanitized = sanitizeTitlePath(title, folder.path)
    if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
    const { decodedTitle, titleDir } = sanitized

    // 1. posterMatches row for this folder + title
    const matchRow = db
      .select()
      .from(posterMatches)
      .where(and(eq(posterMatches.folderId, id), eq(posterMatches.title, decodedTitle)))
      .get()

    // 1b. plexCollections row (for Plex-managed collection posters)
    const collectionRow = db
      .select()
      .from(plexCollections)
      .where(and(eq(plexCollections.folderId, id), eq(plexCollections.title, decodedTitle)))
      .get()

    // 2. mediaItems row (only if there's a match)
    const mediaRow = matchRow
      ? db
          .select()
          .from(mediaItems)
          .where(
            and(
              eq(mediaItems.tmdbId, matchRow.tmdbId),
              eq(mediaItems.mediaType, matchRow.mediaType)
            )
          )
          .get()
      : null

    // 3. seasonPosterStates rows for this folder + title
    const seasonRows = db
      .select()
      .from(seasonPosterStates)
      .where(and(eq(seasonPosterStates.folderId, id), eq(seasonPosterStates.dirTitle, decodedTitle)))
      .orderBy(asc(seasonPosterStates.seasonNumber))
      .all()

    // Disk scan — detect SeasonNN.* files not already in DB
    const dbSeasonNumbers = new Set(seasonRows.map((r) => r.seasonNumber))
    const diskSeasons: { seasonNumber: number }[] = []
    try {
      const files = readdirSync(titleDir)
      for (const f of files) {
        const m = SEASON_FILE_RE.exec(f)
        if (!m) continue
        const num = parseInt(m[1]!, 10)
        if (!isNaN(num) && !dbSeasonNumbers.has(num)) {
          diskSeasons.push({ seasonNumber: num })
          dbSeasonNumbers.add(num)
        }
      }
    } catch (err) {
      logger.warn({ msg: "season_disk_scan_failed", titleDir, err: err instanceof Error ? err.message : String(err) })
    }

    // Build a name lookup from mediaRow.seasons JSON
    const seasonNameMap = new Map<number, string>()
    if (mediaRow?.seasons) {
      const parsed = JSON.parse(mediaRow.seasons) as { season_number: number; name: string }[]
      for (const s of parsed) {
        seasonNameMap.set(s.season_number, s.name)
      }
    }

    // Enrich collection with name, overview, and members
    let collectionName: string | null = null
    let collectionOverview: string | null = null
    let processedMembers: { title: string; year: number | null; inPlex: boolean }[] = []

    if (collectionRow) {
      const memberRows = db
        .select()
        .from(collectionMembers)
        .where(eq(collectionMembers.collectionId, collectionRow.id))
        .all()

      const settings = getSettings()
      const apiKey = settings?.tmdbApiKey ?? ""

      let tmdbDetails: Awaited<ReturnType<typeof getCollectionDetails>> | null = null
      if (collectionRow.tmdbId != null && apiKey) {
        try {
          tmdbDetails = await getCollectionDetails(collectionRow.tmdbId, apiKey)
        } catch (err) {
          logger.warn({ msg: "collection_info_details_failed", collectionId: collectionRow.id, err: err instanceof Error ? err.message : String(err) })
        }
      }

      collectionName = tmdbDetails?.name ?? collectionRow.title
      collectionOverview = tmdbDetails?.overview ?? collectionRow.summary ?? null

      if (tmdbDetails) {
        // With TMDB: emit all TMDB parts with inPlex flag, sorted by year asc
        const plexIds = new Set(memberRows.map((m) => m.memberTmdbId).filter((id): id is number => id !== null))
        processedMembers = tmdbDetails.parts
          .map((p) => ({ title: p.title, year: p.year, inPlex: plexIds.has(p.id) }))
          .sort((a, b) => {
            if (a.year === null && b.year === null) return 0
            if (a.year === null) return 1
            if (b.year === null) return -1
            return a.year - b.year
          })
      } else {
        // Plex-only: all members present, sorted alphabetically
        processedMembers = memberRows
          .map((m) => ({ title: m.memberTitle, year: null, inPlex: true }))
          .sort((a, b) => a.title.localeCompare(b.title))
      }
    }

    const seasons = [
      ...seasonRows.map((r) => ({
        seasonNumber: r.seasonNumber,
        name: seasonNameMap.get(r.seasonNumber) ?? null,
        hasPoster: r.hasPoster,
        // TMDB's season list is the truth; a stored row TMDB doesn't list is tagged.
        tmdbVerified: seasonNameMap.size === 0 || seasonNameMap.has(r.seasonNumber),
      })),
      ...diskSeasons.map((s) => ({
        seasonNumber: s.seasonNumber,
        name: null,
        hasPoster: true,
        tmdbVerified: false,
      })),
    ].sort((a, b) => a.seasonNumber - b.seasonNumber)

    const response = {
      dirTitle: decodedTitle,
      folderLabel: folder.label,
      folderPath: folder.path,
      match: matchRow
        ? {
            tmdbId: matchRow.tmdbId,
            mediaType: matchRow.mediaType as "movie" | "tv",
            matchSource: matchRow.matchSource,
            matchedAt: matchRow.matchedAt,
          }
        : null,
      media: mediaRow
        ? {
            title: mediaRow.title,
            originalTitle: mediaRow.originalTitle,
            year: mediaRow.year,
            overview: mediaRow.overview,
            tagline: mediaRow.tagline,
            genres: mediaRow.genres
              ? (JSON.parse(mediaRow.genres) as { id: number; name: string }[])
              : [],
            runtime: mediaRow.runtime,
            voteAverage: mediaRow.voteAverage,
            imdbId: mediaRow.imdbId,
            certification: mediaRow.certification,
            status: mediaRow.status,
            originalLanguage: mediaRow.originalLanguage,
            numberOfSeasons: mediaRow.numberOfSeasons,
            numberOfEpisodes: mediaRow.numberOfEpisodes,
            firstAirDate: mediaRow.firstAirDate,
            lastAirDate: mediaRow.lastAirDate,
            inProduction: mediaRow.inProduction === null ? null : Boolean(mediaRow.inProduction),
            networks: mediaRow.networks
              ? (JSON.parse(mediaRow.networks) as { id: number; name: string }[])
              : [],
          }
        : null,
      seasons,
      syncedAt: mediaRow?.syncedAt ?? null,
      collection: collectionRow
        ? {
            id: collectionRow.id,
            tmdbId: collectionRow.tmdbId ?? null,
            // same rule as the editor preview: a matched title is not treated as a collection
            hasLogo: !matchRow && findCollectionLogo(collectionRow.title) !== null,
            name: collectionName,
            overview: collectionOverview,
            members: processedMembers,
          }
        : null,
    }

    return NextResponse.json(response)
  } catch (err) {
    logger.error({ msg: "poster_info_get_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
