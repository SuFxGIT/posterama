// lib/activity-types.ts — Activity log shapes, safe to import from client components.

export type ActivityKind = "templates" | "posters" | "tasks" | "housekeeping"
export type ActivityLevel = "info" | "error"

/** One title an entry touched. `result` says what happened to it. */
export type ActivityItem = {
  title: string
  result?: "applied" | "skipped" | "failed" | "restored" | "saved" | "trashed" | "merged" | "created" | "deleted"
  note?: string
}

export type ActivityEntry = {
  id: number
  ts: number
  kind: ActivityKind
  level: ActivityLevel
  summary: string
  trigger: string | null
  count: number
  items: ActivityItem[]
}

/** A background job while it runs (lib/jobs.ts). */
export type RunningJob = {
  id: string
  kind: "bulk-apply"
  label: string
  folderId: string
  startedAt: number
  total: number
  applied: number
  skipped: number
  failed: number
  stopping: boolean
  current: string[]
}

export const ACTIVITY_KINDS: { kind: ActivityKind; label: string; dot: string }[] = [
  { kind: "templates", label: "Templates", dot: "bg-primary" },
  { kind: "posters", label: "Posters", dot: "bg-green-500" },
  { kind: "tasks", label: "Tasks", dot: "bg-sky-500" },
  { kind: "housekeeping", label: "Housekeeping", dot: "bg-amber-500" },
]

export function kindMeta(kind: ActivityKind) {
  return ACTIVITY_KINDS.find((k) => k.kind === kind) ?? ACTIVITY_KINDS[0]!
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago". */
export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 60) return "just now"
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.floor(h / 24)
  return d === 1 ? "yesterday" : `${d} days ago`
}
