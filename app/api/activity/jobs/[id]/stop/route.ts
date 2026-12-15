// app/api/activity/jobs/[id]/stop/route.ts — stops a job after the titles in progress.
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { stopJob } from "@/lib/jobs"

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return stopJob(id) ? NextResponse.json({ stopping: true }) : new NextResponse(null, { status: 404 })
}
