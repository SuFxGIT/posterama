"use client"

import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { ActivityEntry, RunningJob } from "@/lib/activity-types"
import { readStored, writeStored } from "@/hooks/use-persistent-state"

type Status = { latest: number; jobs: RunningJob[] }

const SEEN_KEY = "posterama:activity-seen"
const SEEN_QUERY = ["activity-seen"]

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as T
}

/**
 * Running jobs and the newest Activity id, polled every 2 s while a job runs and
 * every 5 s otherwise. When something finishes, Activity lists and poster grids refresh.
 */
export function useActivityStatus() {
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: ["activity-status"],
    queryFn: ({ signal }) => getJson<Status>("/api/activity/status", signal),
    refetchInterval: (q) => ((q.state.data as Status | undefined)?.jobs.length ? 2_000 : 5_000),
  })
  const latest = query.data?.latest
  const prev = React.useRef<number | undefined>(undefined)
  React.useEffect(() => {
    if (latest === undefined) return
    if (prev.current !== undefined && prev.current !== latest) {
      void qc.invalidateQueries({ queryKey: ["activity"] })
      void qc.invalidateQueries({ queryKey: ["posters"] })
    }
    prev.current = latest
  }, [latest, qc])
  return { latest: latest ?? 0, jobs: query.data?.jobs ?? [] }
}

export function useActivity(limit: number) {
  return useQuery({
    queryKey: ["activity", limit],
    queryFn: ({ signal }) => getJson<{ entries: ActivityEntry[] }>(`/api/activity?limit=${limit}`, signal),
    select: (d) => d.entries,
  })
}

/** Id of the newest entry the user has seen on the Activity page (localStorage). */
export function useActivitySeen(): [number, (id: number) => void] {
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: SEEN_QUERY,
    queryFn: () => readStored<number>("local", SEEN_KEY) ?? 0,
    staleTime: Infinity,
  })
  const markSeen = React.useCallback((id: number) => {
    writeStored("local", SEEN_KEY, id)
    qc.setQueryData(SEEN_QUERY, id)
  }, [qc])
  return [data ?? 0, markSeen]
}

/** Entries newer than the seen marker (capped at 200 → "99+" in the UI). */
export function useActivityNewCount(latest: number): number {
  const [seen] = useActivitySeen()
  const { data } = useQuery({
    queryKey: ["activity", "since", seen, latest],
    queryFn: ({ signal }) => getJson<{ entries: ActivityEntry[] }>(`/api/activity?limit=200&since=${seen}`, signal),
    enabled: latest > seen,
  })
  return latest > seen ? (data?.entries.length ?? 0) : 0
}

export async function stopJob(id: string): Promise<void> {
  await fetch(`/api/activity/jobs/${id}/stop`, { method: "POST" })
}
