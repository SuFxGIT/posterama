export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { listTemplates } from "@/lib/template-loader"
import { favoriteTemplateIds } from "@/lib/template-favorites"
import { logger } from "@/lib/logger"

export async function GET() {
  try {
    const templates = await listTemplates()
    const favorites = favoriteTemplateIds()
    return NextResponse.json({ templates: templates.map((t) => ({ ...t, favorite: favorites.has(t.id) })) })
  } catch (err) {
    logger.error({ err }, "Failed to list templates")
    return NextResponse.json({ error: "Failed to list templates" }, { status: 500 })
  }
}
