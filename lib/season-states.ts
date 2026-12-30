// lib/season-states.ts — server-only. Records that a season now has a poster, so the
// season count on poster cards is right before the next sync. Only seasons TMDB lists
// (the rows sync wrote) are updated: a poster for any other season is never counted.
import { and, eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { seasonPosterStates } from "@/lib/schema"
import { logger } from "@/lib/logger"

export function markSeasonPoster(folderId: string, dirTitle: string, seasonNumber: number): void {
  try {
    db.update(seasonPosterStates)
      .set({ hasPoster: true })
      .where(and(
        eq(seasonPosterStates.folderId, folderId),
        eq(seasonPosterStates.dirTitle, dirTitle),
        eq(seasonPosterStates.seasonNumber, seasonNumber),
      ))
      .run()
  } catch (err) {
    logger.warn({ msg: "season_poster_state_update_failed", folderId, title: dirTitle, seasonNumber, err: String(err) })
  }
}
