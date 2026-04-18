export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getTemplateRepoById, deleteTemplateRepo } from "@/lib/template-repos"
import { logger } from "@/lib/logger"

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const repo = getTemplateRepoById(id)
    if (!repo) return new NextResponse(null, { status: 404 })
    deleteTemplateRepo(id)
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    logger.error({ err }, "Failed to delete template repository")
    return NextResponse.json({ error: "Failed to delete repository" }, { status: 500 })
  }
}
