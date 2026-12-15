"use client"

import * as React from "react"
import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { AlertTriangle, CheckCircle2, CircleSlash, Film, LibraryBig, RefreshCw, Tv, XCircle } from "lucide-react"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Button } from "@/components/ui/button"
import { timeAgo } from "@/lib/activity-types"
import type { DashboardStats, FolderStats } from "@/lib/dashboard-stats"
import { cn } from "@/lib/utils"

/** An enabled task with no run for this long is overdue (daily tasks get half a day of slack). */
const OVERDUE_MS = 36 * 60 * 60 * 1000

const fmt = (n: number) => n.toLocaleString()
const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0)
const pctLabel = (part: number, whole: number) => {
  if (whole === 0) return "—"
  const p = pct(part, whole)
  return `${p >= 99.95 || p === 0 || Number.isInteger(p) ? Math.round(p) : p.toFixed(1)}%`
}

async function fetchStats(signal: AbortSignal): Promise<DashboardStats> {
  const res = await fetch("/api/dashboard", { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as DashboardStats
}

/** One ratio against its whole. Fill and track share a hue. */
function Meter({ label, part, whole }: { label: string; part: number; whole: number }) {
  const value = pct(part, whole)
  return (
    <div
      className="grid grid-cols-[minmax(0,8.5rem)_1fr] sm:grid-cols-[8.5rem_1fr_9rem] items-center gap-x-3 gap-y-1 text-xs"
      title={`${label}: ${fmt(part)} of ${fmt(whole)} (${pctLabel(part, whole)})`}
    >
      <span className="text-muted-foreground truncate">{label}</span>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={whole}
        aria-valuenow={part}
        aria-valuetext={`${fmt(part)} of ${fmt(whole)}`}
        className="h-2 rounded-full bg-primary/15 overflow-hidden"
      >
        {whole > 0 && part > 0 && (
          <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(value, 1.5)}%` }} />
        )}
      </div>
      <span className="tabular-nums text-right col-span-2 sm:col-span-1">
        {fmt(part)} / {fmt(whole)} <span className="text-muted-foreground">· {pctLabel(part, whole)}</span>
      </span>
    </div>
  )
}

function StatTile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="flex flex-col gap-1.5 border p-4 min-w-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold leading-none">{value}</span>
      {detail && <span className="text-xs text-muted-foreground truncate">{detail}</span>}
    </div>
  )
}

function FolderCard({ f }: { f: FolderStats }) {
  const Icon = f.type === "tv" ? Tv : f.type === "collection" ? LibraryBig : Film
  const noun = f.type === "tv" ? "shows" : "titles"
  return (
    <section aria-labelledby={`folder-${f.id}`} className="flex flex-col gap-4 border p-4 min-w-0">
      <div className="flex items-center gap-2 min-w-0">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <h2 id={`folder-${f.id}`} className="text-sm font-medium truncate">{f.label}</h2>
        <span className="text-xs text-muted-foreground truncate">
          {fmt(f.titles)} {noun}{f.collections > 0 ? ` · ${fmt(f.collections)} collections` : ""}
        </span>
        <Button asChild variant="ghost" size="sm" className="ml-auto shrink-0">
          <Link href={`/asset-folders/${f.id}`}>Open</Link>
        </Button>
      </div>

      <div className="flex flex-col gap-2.5">
        <Meter label="Posters" part={f.titlesWithPoster} whole={f.titles} />
        <Meter label="Matched to TMDB" part={f.matched} whole={f.titles} />
        {f.collections > 0 && <Meter label="Collection posters" part={f.collectionsWithPoster} whole={f.collections} />}
        {f.seasons && f.seasons.total > 0 && <Meter label="Season posters" part={f.seasons.withPoster} whole={f.seasons.total} />}
        <Meter label="Edited in Posterama" part={f.edited} whole={f.titles} />
      </div>

      <div className="text-xs">
        {f.missing === 0 ? (
          <p className="flex items-center gap-1.5 text-muted-foreground">
            <CheckCircle2 className="size-3.5 text-green-600 dark:text-green-500" aria-hidden="true" />
            Every {f.type === "tv" ? "show" : "title"} has a poster
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <AlertTriangle className="size-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              Missing a poster: <span className="text-foreground font-medium">{fmt(f.missing)}</span>
            </p>
            <ul className="flex flex-wrap gap-1.5">
              {f.missingSample.map((t) => (
                <li key={t} className="border px-1.5 py-0.5 text-[11px] truncate max-w-56" title={t}>{t}</li>
              ))}
              {f.missing > f.missingSample.length && (
                <li className="px-1.5 py-0.5 text-[11px] text-muted-foreground">+{fmt(f.missing - f.missingSample.length)} more</li>
              )}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}

function TaskRow({ t, now }: { t: DashboardStats["tasks"][number]; now: number }) {
  const failed = t.lastRunStatus === "error"
  const overdue = t.enabled && (t.lastRunAt == null || now - t.lastRunAt > OVERDUE_MS)
  return (
    <li className="grid grid-cols-[1fr_auto] gap-3 py-2 border-b last:border-b-0 text-xs items-center">
      <div className="flex flex-col min-w-0">
        <span className="truncate">{t.label}</span>
        <span className="text-muted-foreground">
          {t.enabled ? "Scheduled" : "Manual only"} · last run {t.lastRunAt ? timeAgo(t.lastRunAt, now) : "never"}
        </span>
      </div>
      {failed ? (
        <span className="flex items-center gap-1 text-destructive"><XCircle className="size-3.5" aria-hidden="true" />Failed</span>
      ) : overdue ? (
        <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400"><AlertTriangle className="size-3.5" aria-hidden="true" />Overdue</span>
      ) : t.lastRunAt ? (
        <span className="flex items-center gap-1 text-muted-foreground"><CheckCircle2 className="size-3.5" aria-hidden="true" />OK</span>
      ) : (
        <span className="flex items-center gap-1 text-muted-foreground"><CircleSlash className="size-3.5" aria-hidden="true" />Not run</span>
      )}
    </li>
  )
}

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading dashboard">
      <Skeleton className="h-32 w-full" />
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24" />)}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        {Array.from({ length: 2 }, (_, i) => <Skeleton key={i} className="h-64" />)}
      </div>
    </div>
  )
}

type SumKey = "titles" | "titlesWithPoster" | "matched" | "collections" | "collectionsWithPoster" | "edited" | "missing"

export default function DashboardPage() {
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ["dashboard"],
    queryFn: ({ signal }) => fetchStats(signal),
    refetchInterval: 60_000,
  })

  const totals = React.useMemo(() => {
    const folders = data?.folders ?? []
    const sum = (k: SumKey) => folders.reduce((a, x) => a + x[k], 0)
    return {
      titles: sum("titles"),
      withPoster: sum("titlesWithPoster"),
      matched: sum("matched"),
      collections: sum("collections"),
      collectionsWithPoster: sum("collectionsWithPoster"),
      edited: sum("edited"),
      missing: sum("missing"),
    }
  }, [data])

  return (
    <div className="flex flex-1 flex-col">
      <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
        <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
        <Separator orientation="vertical" className="h-4" />
        <h1 className="text-sm font-medium">Dashboard</h1>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={() => void refetch()} disabled={isFetching}>
          <RefreshCw data-icon="inline-start" className={cn(isFetching && "animate-spin")} aria-hidden="true" />
          Refresh
        </Button>
      </header>

      <main id="main-content" className="flex-1 p-4 sm:p-6">
        <div className="flex flex-col gap-6 max-w-6xl mx-auto">
          {isLoading ? (
            <DashboardSkeleton />
          ) : isError || !data ? (
            <p className="text-sm text-destructive">
              Couldn&apos;t load the dashboard.{" "}
              <button type="button" className="underline" onClick={() => void refetch()}>Try again</button>
            </p>
          ) : data.folders.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No asset folders yet. <Link href="/asset-folders" className="underline">Add one</Link> to see stats here.
            </p>
          ) : (
            <>
              <section aria-label="Poster coverage" className="flex flex-col gap-3 border p-5">
                <span className="text-xs text-muted-foreground">Poster coverage across all asset folders</span>
                <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
                  <span className="text-5xl font-semibold leading-none" data-testid="coverage">
                    {pctLabel(totals.withPoster, totals.titles)}
                  </span>
                  <span className="text-sm text-muted-foreground pb-1">
                    {fmt(totals.withPoster)} of {fmt(totals.titles)} titles have a poster
                    {totals.missing > 0 ? ` · ${fmt(totals.missing)} missing` : ""}
                  </span>
                </div>
                <div
                  role="meter"
                  aria-label="Poster coverage"
                  aria-valuemin={0}
                  aria-valuemax={totals.titles}
                  aria-valuenow={totals.withPoster}
                  className="h-2 rounded-full bg-primary/15 overflow-hidden"
                >
                  <div className="h-full rounded-full bg-primary" style={{ width: `${pct(totals.withPoster, totals.titles)}%` }} />
                </div>
              </section>

              <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
                <StatTile
                  label="Titles"
                  value={fmt(totals.titles)}
                  detail={`in ${data.folders.length} asset folder${data.folders.length === 1 ? "" : "s"}`}
                />
                <StatTile
                  label="Matched to TMDB"
                  value={pctLabel(totals.matched, totals.titles)}
                  detail={`${fmt(totals.matched)} of ${fmt(totals.titles)}`}
                />
                <StatTile
                  label="Collection posters"
                  value={pctLabel(totals.collectionsWithPoster, totals.collections)}
                  detail={`${fmt(totals.collectionsWithPoster)} of ${fmt(totals.collections)} collections`}
                />
                <StatTile label="Edited in Posterama" value={fmt(totals.edited)} detail="originals kept, restorable" />
              </div>

              <div className="grid gap-4 xl:grid-cols-2">
                {data.folders.map((f) => <FolderCard key={f.id} f={f} />)}
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <section aria-labelledby="week-title" className="flex flex-col gap-3 border p-4">
                  <div className="flex items-center">
                    <h2 id="week-title" className="text-sm font-medium">Last 7 days</h2>
                    <Link href="/activity" className="ml-auto text-xs text-muted-foreground hover:text-foreground hover:underline">
                      Activity
                    </Link>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <StatTile
                      label="Posters from templates"
                      value={fmt(data.week.postersApplied)}
                      detail={`${fmt(data.week.templateRuns)} template run${data.week.templateRuns === 1 ? "" : "s"}`}
                    />
                    <StatTile label="Saved from the editor" value={fmt(data.week.editorSaves)} />
                    <StatTile label="Originals restored" value={fmt(data.week.restores)} />
                    <StatTile label="Errors" value={fmt(data.week.errors)} detail={data.week.errors ? "see Activity" : "none"} />
                  </div>
                </section>

                <section aria-labelledby="tasks-title" className="flex flex-col gap-1 border p-4">
                  <div className="flex items-center">
                    <h2 id="tasks-title" className="text-sm font-medium">Scheduled tasks</h2>
                    <Link href="/schedule" className="ml-auto text-xs text-muted-foreground hover:text-foreground hover:underline">
                      Tasks
                    </Link>
                  </div>
                  <ul>{data.tasks.map((t) => <TaskRow key={t.id} t={t} now={data.generatedAt} />)}</ul>
                </section>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
