export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { nanoid } from "nanoid"
import { z } from "zod"
import {
  getTemplateRepos,
  insertTemplateRepo,
  deriveDirName,
  deriveUniqueDirName,
} from "@/lib/template-repos"
import { logger } from "@/lib/logger"

const createRepoSchema = z.object({
  url: z.string().regex(/^(https?|git):\/\/[^\s'";<>&|`]+$/),
  label: z.string().min(1).max(100),
})

export async function GET() {
  try {
    return NextResponse.json({ repos: getTemplateRepos() })
  } catch {
    return NextResponse.json({ error: "Failed to fetch repositories" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json()
    const parsed = createRepoSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }
    const { url, label } = parsed.data

    const baseName = deriveDirName(url)
    if (!baseName) {
      return NextResponse.json(
        { error: "Could not derive directory name from URL — check the URL format" },
        { status: 400 }
      )
    }

    const allRepos = getTemplateRepos()
    const dup = allRepos.find((r) => r.url === url)
    if (dup) {
      return NextResponse.json({ error: "Repository URL already exists" }, { status: 409 })
    }

    const dirName = deriveUniqueDirName(url, allRepos.map((r) => r.dirName))
    const repo = insertTemplateRepo({ id: nanoid(), url, label, dirName })
    logger.info({ msg: "template_repo_added", id: repo.id, url, label, dirName })
    return NextResponse.json({ repo }, { status: 201 })
  } catch (err) {
    logger.error({ err }, "Failed to add template repository")
    return NextResponse.json({ error: "Failed to add repository" }, { status: 500 })
  }
}
