export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getTemplateRepoById, syncTemplateRepo } from "@/lib/template-repos"
import { logger } from "@/lib/logger"

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const repo = getTemplateRepoById(id)
  if (!repo) return new NextResponse(null, { status: 404 })

  try {
    await syncTemplateRepo(repo)
    const updated = getTemplateRepoById(id)!
    logger.info({ msg: "template_repo_synced", repoId: id, url: repo.url })
    return NextResponse.json({ repo: updated })
  } catch (err) {
    logger.error({ err, repoId: id }, "Sync failed")
    const updated = getTemplateRepoById(id)!
    const message = err instanceof Error ? err.message : "Sync failed"
    return NextResponse.json({ repo: updated, error: message }, { status: 500 })
  }
}
