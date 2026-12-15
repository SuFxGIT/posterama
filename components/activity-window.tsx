"use client"

import * as React from "react"
import Link from "next/link"
import { Loader2, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import {
  SidebarGroup, SidebarGroupContent, SidebarGroupLabel,
} from "@/components/ui/sidebar"
import { kindMeta, timeAgo, type ActivityEntry, type RunningJob } from "@/lib/activity-types"
import { stopJob, useActivity } from "@/hooks/use-activity"
import { cn } from "@/lib/utils"

const RECENT_COUNT = 5

export function NewBadge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null
  return (
    <span
      className={cn("rounded-full bg-primary px-1.5 text-[10px] font-semibold leading-4 text-primary-foreground tabular-nums", className)}
      title={`${count} new since you last opened Activity`}
    >
      {count > 99 ? "99+" : count} new
    </span>
  )
}

/** A running job: what it is, a progress bar, counts, and Stop. */
export function JobRow({ job, compact = false }: { job: RunningJob; compact?: boolean }) {
  const done = job.applied + job.skipped + job.failed
  const [stopping, setStopping] = React.useState(job.stopping)
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <div className="flex items-center gap-2 min-w-0">
        <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden="true" />
        <span className={cn("truncate font-medium", compact ? "text-xs" : "text-sm")}>{job.label}</span>
        <Button
          variant="ghost"
          size={compact ? "icon-xs" : "sm"}
          className="ml-auto shrink-0"
          disabled={stopping}
          aria-label={`Stop ${job.label}`}
          title="Stop after the posters in progress"
          onClick={() => { setStopping(true); void stopJob(job.id) }}
        >
          <Square aria-hidden="true" className={compact ? undefined : "mr-1"} />
          {!compact && (stopping ? "Stopping…" : "Stop")}
        </Button>
      </div>
      <Progress value={job.total ? (done / job.total) * 100 : 0} className="h-1" />
      <p className="text-[11px] text-muted-foreground tabular-nums truncate">
        {stopping ? "Stopping · " : ""}{done} of {job.total}
        {job.skipped ? ` · ${job.skipped} skipped` : ""}
        {job.failed ? ` · ${job.failed} failed` : ""}
        {!compact && job.current.length > 0 ? ` · now: ${job.current.join(", ")}` : ""}
      </p>
    </div>
  )
}

function itemsMeta(e: ActivityEntry): string {
  const first = e.items[0]?.title
  if (!first) return ""
  return e.count > 1 ? `${first} +${e.count - 1}` : first
}

function entryTooltip(e: ActivityEntry): string {
  const lines = [e.summary, ...e.items.slice(0, 6).map((i) => `• ${i.title}${i.result ? ` (${i.result})` : ""}`)]
  if (e.count > 6) lines.push(`… and ${e.count - 6} more`)
  return lines.join("\n")
}

/** Sidebar window: running jobs plus the last few Activity entries. */
export function ActivityWindow({ jobs, newCount }: { jobs: RunningJob[]; newCount: number }) {
  const { data: entries, isLoading } = useActivity(RECENT_COUNT)
  const [, tick] = React.useReducer((n: number) => n + 1, 0)
  React.useEffect(() => {
    const t = setInterval(tick, 30_000)
    return () => clearInterval(t)
  }, [])

  return (
    <SidebarGroup className="mt-auto group-data-[collapsible=icon]:hidden">
      <SidebarGroupLabel className="gap-2">
        Recent activity
        <NewBadge count={newCount} />
        <Link href="/activity" className="ml-auto text-[11px] text-sidebar-foreground/70 hover:text-sidebar-foreground hover:underline">
          View all
        </Link>
      </SidebarGroupLabel>
      <SidebarGroupContent className="flex flex-col gap-3 px-2 pt-1">
        {jobs.map((job) => <JobRow key={job.id} job={job} compact />)}

        {isLoading ? (
          Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-8 w-full" />)
        ) : !entries?.length && jobs.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing yet</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {entries?.map((e) => (
              <li key={e.id}>
                <Link href="/activity" className="flex gap-2 min-w-0 rounded-sm hover:bg-sidebar-accent -mx-1 px-1 py-0.5" title={entryTooltip(e)}>
                  <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", kindMeta(e.kind).dot)} aria-hidden="true" />
                  <span className="flex flex-col min-w-0">
                    <span className={cn("text-xs line-clamp-2", e.level === "error" && "text-destructive")}>{e.summary}</span>
                    <span className="font-mono text-[10px] text-muted-foreground truncate">
                      {timeAgo(e.ts)}{itemsMeta(e) ? ` · ${itemsMeta(e)}` : ""}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
