export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { and, eq, sql } from "drizzle-orm"
import { db, getAssetFolderById, getSettings } from "@/lib/db"
import { mediaItems, posterMatches, seasonPosterStates } from "@/lib/schema"
import { matchPosterSchema } from "@/lib/validators"
import { getMovieDetails, getTvDetails, TmdbConfigError, TmdbUpstreamError, type TmdbTvDetails } from "@/lib/tmdb"
import { logger } from "@/lib/logger"
import { refreshFolderStats } from "@/lib/folder-stats"

type MatchResponse = {
  tmdbId: number
  mediaType: "movie" | "tv"
  title: string
  year: number | null
  genres: { id: number; name: string }[]
  certification: string | null
  voteAverage: number
  posterPath: string | null
  matchSource: "plex" | "tmdb-id" | "imdb-id" | "search" | "manual" | null
  numberOfSeasons: number | null
  /** Every season Posterama knows for the show, Specials included (the card's "x / total"). */
  seasonCount: number | null
  seasonPosterCount: number | null
}

// GET /api/asset-folders/[id]/matches
// Returns Record<dirTitle, MatchResponse> for all matched posters in this folder.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const folder = getAssetFolderById(id)
    if (!folder) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const rows = db
      .select({
        dirTitle: posterMatches.title,
        tmdbId: mediaItems.tmdbId,
        mediaType: mediaItems.mediaType,
        mediaTitle: mediaItems.title,
        year: mediaItems.year,
        genres: mediaItems.genres,
        certification: mediaItems.certification,
        voteAverage: mediaItems.voteAverage,
        posterPath: mediaItems.posterPath,
        matchSource: posterMatches.matchSource,
        numberOfSeasons: mediaItems.numberOfSeasons,
      })
      .from(posterMatches)
      .innerJoin(
        mediaItems,
        and(
          eq(posterMatches.tmdbId, mediaItems.tmdbId),
          eq(posterMatches.mediaType, mediaItems.mediaType)
        )
      )
      .where(eq(posterMatches.folderId, id))
      .all()

    const seasonCounts = db
      .select({
        dirTitle: seasonPosterStates.dirTitle,
        presentCount: sql<number>`SUM(${seasonPosterStates.hasPoster})`,
        total: sql<number>`COUNT(*)`,
      })
      .from(seasonPosterStates)
      .where(eq(seasonPosterStates.folderId, id))
      .groupBy(seasonPosterStates.dirTitle)
      .all()

    const seasonCountMap = new Map(seasonCounts.map((r) => [r.dirTitle, r.presentCount]))
    const seasonTotalMap = new Map(seasonCounts.map((r) => [r.dirTitle, r.total]))

    const record: Record<string, MatchResponse> = {}
    for (const row of rows) {
      record[row.dirTitle] = {
        tmdbId: row.tmdbId,
        mediaType: row.mediaType as "movie" | "tv",
        title: row.mediaTitle,
        year: row.year,
        genres: row.genres
          ? (JSON.parse(row.genres) as { id: number; name: string }[])
          : [],
        certification: row.certification,
        voteAverage: row.voteAverage ?? 0,
        posterPath: row.posterPath,
        matchSource: row.matchSource ?? null,
        numberOfSeasons: row.numberOfSeasons,
        seasonCount: seasonTotalMap.get(row.dirTitle) ?? null,
        seasonPosterCount: seasonCountMap.get(row.dirTitle) ?? null,
      }
    }

    return NextResponse.json(record)
  } catch (err) {
    logger.error({ msg: "matches_get_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// POST /api/asset-folders/[id]/matches
// Body: { title, tmdbId, mediaType }
// Fetches full TMDB details, upserts media_items + poster_matches in a transaction.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const folder = getAssetFolderById(id)
    if (!folder) return NextResponse.json({ error: "Not found" }, { status: 404 })

    const body: unknown = await request.json()
    const parsed = matchPosterSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }

    const { title, tmdbId, mediaType } = parsed.data

    if (mediaType !== folder.type) {
      return NextResponse.json(
        { error: `Media type mismatch: folder is ${folder.type}` },
        { status: 400 }
      )
    }

    const settings = getSettings()
    const apiKey = settings?.tmdbApiKey ?? ""

    const details =
      mediaType === "movie"
        ? await getMovieDetails(tmdbId, apiKey)
        : await getTvDetails(tmdbId, apiKey)

    const now = Date.now()
    db.transaction((tx) => {
      tx.insert(mediaItems)
        .values({ ...details, syncedAt: now })
        .onConflictDoUpdate({
          target: [mediaItems.tmdbId, mediaItems.mediaType],
          set: { ...details, syncedAt: now },
        })
        .run()

      tx.insert(posterMatches)
        .values({ folderId: id, title, tmdbId, mediaType, matchSource: "manual", matchedAt: now })
        .onConflictDoUpdate({
          target: [posterMatches.folderId, posterMatches.title],
          set: { tmdbId, mediaType, matchSource: "manual", matchedAt: now },
        })
        .run()
    })

    const response: MatchResponse = {
      tmdbId: details.tmdbId,
      mediaType: details.mediaType,
      title: details.title,
      year: details.year,
      genres: JSON.parse(details.genres) as { id: number; name: string }[],
      certification: details.certification,
      voteAverage: details.voteAverage,
      posterPath: details.posterPath,
      matchSource: "manual",
      numberOfSeasons: mediaType === "tv" ? (details as TmdbTvDetails).numberOfSeasons : null,
      seasonCount: null,
      seasonPosterCount: null,
    }

    logger.info({ msg: "poster_matched", folderId: id, title, tmdbId, mediaType })
    refreshFolderStats(id)
    return NextResponse.json(response)
  } catch (err) {
    if (err instanceof TmdbConfigError) {
      return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
    }
    if (err instanceof TmdbUpstreamError) {
      if (err.notFound) {
        return NextResponse.json({ error: "TMDB ID not found" }, { status: 400 })
      }
      return NextResponse.json({ error: "TMDB request failed" }, { status: 502 })
    }
    logger.error({ msg: "matches_post_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

// DELETE /api/asset-folders/[id]/matches?title=<url-encoded>
// Removes the poster_matches row for this folder+title. Does not touch media_items.
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const { searchParams } = new URL(request.url)
    const title = searchParams.get("title")

    if (!title) {
      return NextResponse.json({ error: "title query param is required" }, { status: 400 })
    }

    const [deleted] = db
      .delete(posterMatches)
      .where(and(eq(posterMatches.folderId, id), eq(posterMatches.title, title)))
      .returning()
      .all()

    if (!deleted) {
      return NextResponse.json({ error: "Match not found" }, { status: 404 })
    }

    logger.info({ msg: "poster_unmatched", folderId: id, title })
    refreshFolderStats(id)
    return new Response(null, { status: 204 })
  } catch (err) {
    logger.error({ msg: "matches_delete_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
