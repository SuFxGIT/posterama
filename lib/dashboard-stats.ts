// lib/dashboard-stats.ts — server-only. Live figures for the dashboard, read from the
// asset folders on disk and the database (the stored folder counts lump collections
// in with unmatched titles, so they're not used here).
import { readdirSync } from "fs"
import { join } from "path"
import { eq, gt } from "drizzle-orm"
import { db } from "@/lib/db"
import { activityLog, assetFolders, plexCollections, posterMatches, scheduledTasks, seasonPosterStates } from "@/lib/schema"
import { findPosterFile, titlesWithOriginal } from "@/lib/poster-files"
import { logger } from "@/lib/logger"

export type FolderStats = {
  id: string
  label: string
  type: "movie" | "tv" | "collection"
  /** Title folders (movies or shows), not counting collection folders. */
  titles: number
  titlesWithPoster: number
  matched: number
  collections: number
  collectionsWithPoster: number
  /** Titles whose poster Posterama replaced (an original is kept). */
  edited: number
  /** TV only: season posters present / known seasons. */
  seasons: { withPoster: number; total: number } | null
  /** Up to 8 titles missing a poster, for a quick look. */
  missingSample: string[]
  missing: number
}

export type DashboardStats = {
  folders: FolderStats[]
  week: { templateRuns: number; postersApplied: number; editorSaves: number; restores: number; errors: number }
  tasks: { id: string; label: string; enabled: boolean; lastRunAt: number | null; lastRunStatus: string | null }[]
  generatedAt: number
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Posters a template run applied. The summary carries the true figure ("Applied X to 120 of 130
 * posters in …"); stored items are capped, so they're only the fallback.
 */
export function appliedCount(summary: string, itemsJson: string): number {
  const m = / to (\d+) of \d+ posters? in /.exec(summary)
  if (m) return Number(m[1])
  try {
    return (JSON.parse(itemsJson) as { result?: string }[]).filter((i) => i.result === "applied").length
  } catch {
    return 0
  }
}

function folderStats(folder: typeof assetFolders.$inferSelect): FolderStats {
  const collectionTitles = new Set(
    db.select({ title: plexCollections.title }).from(plexCollections).where(eq(plexCollections.folderId, folder.id)).all().map((r) => r.title),
  )
  const matchedTitles = new Set(
    db.select({ title: posterMatches.title }).from(posterMatches).where(eq(posterMatches.folderId, folder.id)).all().map((r) => r.title),
  )
  const edited = titlesWithOriginal(folder.id)

  let dirs: string[] = []
  try {
    dirs = readdirSync(folder.path, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
  } catch (err) {
    logger.warn({ msg: "dashboard_readdir_failed", folderId: folder.id, err: String(err) })
  }

  const s: FolderStats = {
    id: folder.id, label: folder.label, type: folder.type,
    titles: 0, titlesWithPoster: 0, matched: 0, collections: 0, collectionsWithPoster: 0,
    edited: 0, seasons: null, missingSample: [], missing: 0,
  }
  for (const name of dirs.sort((a, b) => a.localeCompare(b))) {
    const hasPoster = findPosterFile(join(folder.path, name)) !== null
    if (collectionTitles.has(name)) {
      s.collections++
      if (hasPoster) s.collectionsWithPoster++
      continue
    }
    s.titles++
    if (hasPoster) s.titlesWithPoster++
    else {
      s.missing++
      if (s.missingSample.length < 8) s.missingSample.push(name)
    }
    if (matchedTitles.has(name)) s.matched++
    if (edited.has(name)) s.edited++
  }

  if (folder.type === "tv") {
    // Only shows still on disk: season rows outlive a removed show folder
    const onDisk = new Set(dirs)
    const rows = db
      .select({ dirTitle: seasonPosterStates.dirTitle, hasPoster: seasonPosterStates.hasPoster })
      .from(seasonPosterStates)
      .where(eq(seasonPosterStates.folderId, folder.id))
      .all()
      .filter((r) => onDisk.has(r.dirTitle) && !collectionTitles.has(r.dirTitle))
    s.seasons = { total: rows.length, withPoster: rows.filter((r) => r.hasPoster).length }
  }
  return s
}

export function getDashboardStats(): DashboardStats {
  const folders = db.select().from(assetFolders).all().map(folderStats)

  const since = Date.now() - WEEK_MS
  const recent = db
    .select({ kind: activityLog.kind, level: activityLog.level, trigger: activityLog.trigger, summary: activityLog.summary, items: activityLog.items })
    .from(activityLog)
    .where(gt(activityLog.ts, since))
    .all()
  const week = { templateRuns: 0, postersApplied: 0, editorSaves: 0, restores: 0, errors: 0 }
  for (const e of recent) {
    if (e.level === "error") week.errors++
    if (e.kind === "templates") {
      week.templateRuns++
      week.postersApplied += appliedCount(e.summary, e.items)
    } else if (e.kind === "posters") {
      if (e.trigger === "editor") week.editorSaves++
      else if (e.summary.startsWith("Restored")) week.restores++
    }
  }

  const tasks = db.select().from(scheduledTasks).all().map((t) => ({
    id: t.id, label: t.label, enabled: t.enabled === 1, lastRunAt: t.lastRunAt ?? null, lastRunStatus: t.lastRunStatus ?? null,
  }))

  return { folders, week, tasks, generatedAt: Date.now() }
}
