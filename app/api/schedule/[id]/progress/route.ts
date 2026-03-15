export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { getProgress } from "@/lib/progress"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const progress = getProgress(id)
  return NextResponse.json(progress)
}
