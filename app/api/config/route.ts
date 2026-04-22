export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"

export type ServerConfig = {
  timezone: string
}

export async function GET(): Promise<NextResponse<ServerConfig>> {
  return NextResponse.json({ timezone: process.env.TZ || "UTC" })
}
