// lib/activity.ts — server-only. The Activity log: one entry per finished action.
import { and, desc, eq, gt, lt, sql } from "drizzle-orm"
import { db } from "@/lib/db"
import { activityLog } from "@/lib/schema"
import { logger } from "@/lib/logger"

import type { ActivityEntry, ActivityItem, ActivityKind, ActivityLevel } from "@/lib/activity-types"
export type { ActivityEntry, ActivityItem, ActivityKind, ActivityLevel }

export const ACTIVITY_MAX_ENTRIES = 3000
export const ACTIVITY_MAX_ITEMS = 1000

function parseItems(json: string): ActivityItem[] {
  try {
    const v = JSON.parse(json) as unknown
    return Array.isArray(v) ? (v as ActivityItem[]) : []
  } catch {
    return []
  }
}

/** Adds an entry and trims the log to the newest ACTIVITY_MAX_ENTRIES. Never throws. */
export function recordActivity(entry: {
  kind: ActivityKind
  summary: string
  items?: ActivityItem[]
  count?: number
  trigger?: string
  level?: ActivityLevel
}): void {
  try {
    const items = entry.items ?? []
    const row = db
      .insert(activityLog)
      .values({
        ts: Date.now(),
        kind: entry.kind,
        level: entry.level ?? "info",
        summary: entry.summary,
        trigger: entry.trigger ?? null,
        count: entry.count ?? items.length,
        items: JSON.stringify(items.slice(0, ACTIVITY_MAX_ITEMS)),
      })
      .returning({ id: activityLog.id })
      .get()
    if (row.id % 100 === 0) {
      db.delete(activityLog).where(lt(activityLog.id, row.id - ACTIVITY_MAX_ENTRIES + 1)).run()
    }
  } catch (err) {
    logger.warn({ msg: "activity_record_failed", err: String(err) })
  }
}

/** Newest first. `since` keeps only entries newer than that id. */
export function readActivity(opts: { limit?: number; kind?: ActivityKind; since?: number } = {}): ActivityEntry[] {
  const limit = Math.min(Math.max(opts.limit ?? 300, 1), ACTIVITY_MAX_ENTRIES)
  const conds = [
    opts.kind ? eq(activityLog.kind, opts.kind) : undefined,
    opts.since != null ? gt(activityLog.id, opts.since) : undefined,
  ].filter((c) => c !== undefined)
  return db
    .select()
    .from(activityLog)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(activityLog.id))
    .limit(limit)
    .all()
    .map((r) => ({ ...r, items: parseItems(r.items) }))
}

/** Id of the newest entry (0 when empty): a cheap "has anything changed" marker. */
export function latestActivityId(): number {
  return db.select({ id: sql<number>`COALESCE(MAX(${activityLog.id}), 0)` }).from(activityLog).get()?.id ?? 0
}
