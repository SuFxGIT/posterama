// app/api/activity/status/route.ts — what the Activity window polls: running jobs and
// the newest entry's id (changes whenever something finishes).
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { latestActivityId } from "@/lib/activity"
import { listJobs } from "@/lib/jobs"

export function GET() {
  return NextResponse.json({ latest: latestActivityId(), jobs: listJobs() })
}
