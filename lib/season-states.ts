// lib/season-states.ts — server-only. Records that a season now has a poster, so the
// season count on poster cards is right before the next sync.
import { db } from "@/lib/db"
import { seasonPosterStates } from "@/lib/schema"
import { logger } from "@/lib/logger"

export function markSeasonPoster(folderId: string, dirTitle: string, seasonNumber: number): void {
  try {
    db.insert(seasonPosterStates)
      .values({ folderId, dirTitle, seasonNumber, hasPoster: true })
      .onConflictDoUpdate({
        target: [seasonPosterStates.folderId, seasonPosterStates.dirTitle, seasonPosterStates.seasonNumber],
        set: { hasPoster: true },
      })
      .run()
  } catch (err) {
    logger.warn({ msg: "season_poster_state_update_failed", folderId, title: dirTitle, seasonNumber, err: String(err) })
  }
}
