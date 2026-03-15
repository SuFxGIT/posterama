export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { getAllCacheStats } from "@/lib/cache"

export async function GET() {
  const stats = getAllCacheStats()
  return NextResponse.json(stats)
}
