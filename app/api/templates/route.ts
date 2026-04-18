export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { listTemplates } from "@/lib/template-loader"
import { logger } from "@/lib/logger"

export async function GET() {
  try {
    const templates = await listTemplates()
    return NextResponse.json({ templates })
  } catch (err) {
    logger.error({ err }, "Failed to list templates")
    return NextResponse.json({ error: "Failed to list templates" }, { status: 500 })
  }
}
