"use client"

import * as React from "react"
import { Search } from "lucide-react"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { JobRow } from "@/components/activity-window"
import { useActivity, useActivitySeen, useActivityStatus } from "@/hooks/use-activity"
import { ACTIVITY_KINDS, kindMeta, type ActivityEntry, type ActivityItem, type ActivityKind } from "@/lib/activity-types"
import { cn } from "@/lib/utils"

const PAGE_LIMIT = 500

const RESULT_STYLE: Record<NonNullable<ActivityItem["result"]>, string> = {
  applied: "text-green-600 dark:text-green-400",
  saved: "text-green-600 dark:text-green-400",
  restored: "text-sky-600 dark:text-sky-400",
  skipped: "text-muted-foreground",
  failed: "text-destructive",
  trashed: "text-muted-foreground",
  merged: "text-green-600 dark:text-green-400",
  created: "text-green-600 dark:text-green-400",
  deleted: "text-destructive",
}

function dayLabel(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
}

function timeLabel(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
}

function ItemLine({ item }: { item: ActivityItem }) {
  return (
    <li className="flex gap-2 min-w-0">
      <span className="truncate">{item.title}</span>
      {item.result && (
        <span className={cn("ml-auto shrink-0", RESULT_STYLE[item.result])}>
          {item.result}{item.note ? ` · ${item.note}` : ""}
        </span>
      )}
    </li>
  )
}

function EntryRow({ e }: { e: ActivityEntry }) {
  const meta = kindMeta(e.kind)
  const hidden = e.count - e.items.length
  return (
    <li className="grid grid-cols-1 gap-1.5 sm:grid-cols-[4rem_6.5rem_1fr] sm:gap-3 py-2.5 border-b last:border-b-0 text-sm">
      {/* Phones: time + type on one line above the summary; wider: their own columns */}
      <div className="flex items-center gap-2 sm:contents">
        <span className="font-mono text-xs text-muted-foreground sm:pt-0.5 tabular-nums">{timeLabel(e.ts)}</span>
        <span className="self-start inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs w-fit">
          <span className={cn("size-1.5 rounded-full", meta.dot)} aria-hidden="true" />
          {meta.label}
        </span>
      </div>
      <div className="flex flex-col gap-1 min-w-0">
        <p className={cn(e.level === "error" && "text-destructive")}>
          {e.summary}
          {e.trigger && <span className="ml-2 font-mono text-xs text-muted-foreground">{e.trigger}</span>}
        </p>
        {e.items.length === 1 ? (
          <ul className="font-mono text-xs text-muted-foreground"><ItemLine item={e.items[0]!} /></ul>
        ) : e.items.length > 1 ? (
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground hover:text-foreground w-fit">
              Show all {e.count.toLocaleString()}
            </summary>
            <ul className="mt-1.5 max-h-72 overflow-y-auto font-mono flex flex-col gap-0.5 pr-2">
              {e.items.map((item, i) => <ItemLine key={i} item={item} />)}
              {hidden > 0 && <li className="italic text-muted-foreground">… and {hidden.toLocaleString()} more</li>}
            </ul>
          </details>
        ) : null}
      </div>
    </li>
  )
}

export default function ActivityPage() {
  const { jobs, latest } = useActivityStatus()
  const { data: entries, isLoading } = useActivity(PAGE_LIMIT)
  const [, markSeen] = useActivitySeen()
  const [kind, setKind] = React.useState<ActivityKind | "all">("all")
  const [search, setSearch] = React.useState("")

  // Opening the page (and anything arriving while it's open) counts as seen
  React.useEffect(() => {
    if (latest > 0) markSeen(latest)
  }, [latest, markSeen])

  const all = entries ?? []
  const q = search.trim().toLowerCase()
  const shown = all.filter((e) =>
    (kind === "all" || e.kind === kind) &&
    (!q || e.summary.toLowerCase().includes(q) || e.items.some((i) => i.title.toLowerCase().includes(q))))

  const days: { label: string; entries: ActivityEntry[] }[] = []
  for (const e of shown) {
    const label = dayLabel(e.ts)
    if (days.at(-1)?.label !== label) days.push({ label, entries: [] })
    days.at(-1)!.entries.push(e)
  }

  const chips: { value: ActivityKind | "all"; label: string; count: number }[] = [
    { value: "all", label: "All", count: all.length },
    ...ACTIVITY_KINDS.map((k) => ({ value: k.kind, label: k.label, count: all.filter((e) => e.kind === k.kind).length })),
  ]

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium">Activity</h1>
      </header>

      <main id="main-content" className="flex-1 p-6">
        <div className="flex flex-col gap-6 max-w-4xl">
          <p className="text-sm text-muted-foreground">
            Everything Posterama changed in the asset folders or ran on its own, newest first.
          </p>

          {jobs.length > 0 && (
            <section aria-label="Running" className="flex flex-col gap-4 border p-4">
              <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Running</h2>
              {jobs.map((job) => <JobRow key={job.id} job={job} />)}
            </section>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {chips.map((c) => (
              <button
                key={c.value}
                type="button"
                aria-pressed={kind === c.value}
                onClick={() => setKind(c.value)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors",
                  kind === c.value ? "bg-primary text-primary-foreground border-primary" : "hover:bg-muted",
                )}
              >
                {c.label}
                <span className="tabular-nums opacity-70">{c.count}</span>
              </button>
            ))}
            <div className="relative ml-auto w-full sm:w-64">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={search}
                onChange={(ev) => setSearch(ev.target.value)}
                placeholder="Search activity"
                aria-label="Search activity"
                className="pl-8 h-8"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex flex-col gap-2">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>
          ) : days.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {all.length === 0 ? "Nothing has happened yet." : "Nothing matches the filter."}
            </p>
          ) : (
            days.map((d) => (
              <section key={d.label} className="flex flex-col">
                <h2 className="font-mono text-xs uppercase tracking-wide text-muted-foreground pb-1 border-b">{d.label}</h2>
                <ul>{d.entries.map((e) => <EntryRow key={e.id} e={e} />)}</ul>
              </section>
            ))
          )}
        </div>
      </main>
    </div>
  )
}
