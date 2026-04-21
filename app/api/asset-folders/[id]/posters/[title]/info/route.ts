export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { and, asc, eq } from "drizzle-orm"
import { db, getAssetFolderById } from "@/lib/db"
import { mediaItems, plexCollections, posterMatches, seasonPosterStates } from "@/lib/schema"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { logger } from "@/lib/logger"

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
    const { decodedTitle } = sanitized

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

    // Build a name lookup from mediaRow.seasons JSON
    const seasonNameMap = new Map<number, string>()
    if (mediaRow?.seasons) {
      const parsed = JSON.parse(mediaRow.seasons) as { season_number: number; name: string }[]
      for (const s of parsed) {
        seasonNameMap.set(s.season_number, s.name)
      }
    }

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
      seasons: seasonRows.map((r) => ({
        seasonNumber: r.seasonNumber,
        name: seasonNameMap.get(r.seasonNumber) ?? null,
        hasPoster: r.hasPoster,
      })),
      syncedAt: mediaRow?.syncedAt ?? null,
      collection: collectionRow
        ? { id: collectionRow.id, tmdbId: collectionRow.tmdbId ?? null }
        : null,
    }

    return NextResponse.json(response)
  } catch (err) {
    logger.error({ msg: "poster_info_get_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
