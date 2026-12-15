// app/api/dashboard/route.ts — live stats for the dashboard.
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getDashboardStats } from "@/lib/dashboard-stats"

export function GET() {
  return NextResponse.json(getDashboardStats())
}
