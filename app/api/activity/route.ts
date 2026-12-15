// app/api/activity/route.ts — the Activity log, newest first.
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { latestActivityId, readActivity, type ActivityKind } from "@/lib/activity"

const KINDS: ActivityKind[] = ["templates", "posters", "tasks"]

export function GET(request: Request) {
  const url = new URL(request.url)
  const limit = Number(url.searchParams.get("limit") ?? 300) || 300
  const kindParam = url.searchParams.get("kind")
  const kind = KINDS.find((k) => k === kindParam)
  const sinceParam = url.searchParams.get("since")
  const since = sinceParam != null && /^\d+$/.test(sinceParam) ? Number(sinceParam) : undefined
  return NextResponse.json({ entries: readActivity({ limit, kind, since }), latest: latestActivityId() })
}
