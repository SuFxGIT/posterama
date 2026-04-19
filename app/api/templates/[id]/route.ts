export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { join, sep } from "path"
import { existsSync, rmSync } from "fs"
import { TEMPLATES_DIR, TEMPLATES_LOCAL_DIR } from "@/lib/constants"
import { TEMPLATE_ID_REGEX, loadTemplate } from "@/lib/template-loader"
import { logger } from "@/lib/logger"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const id = decodeURIComponent((await params).id)

  if (!TEMPLATE_ID_REGEX.test(id)) {
    return NextResponse.json({ error: "Invalid template ID" }, { status: 400 })
  }

  try {
    const template = await loadTemplate(id)
    return NextResponse.json({
      id,
      name: template.name,
      description: template.description,
      steps: template.steps.map((s) => ({ name: s.name, condition: s.condition })),
    })
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Template not found:")) {
      return NextResponse.json({ error: "Template not found" }, { status: 404 })
    }
    logger.error({ err, id }, "Failed to load template")
    return NextResponse.json({ error: "Failed to load template" }, { status: 500 })
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const id = decodeURIComponent((await params).id)

  if (!TEMPLATE_ID_REGEX.test(id) || !id.startsWith("local/")) {
    return NextResponse.json(
      { error: "Only local templates can be deleted" },
      { status: 400 }
    )
  }

  const templateDir = join(TEMPLATES_DIR, id)
  // Path-traversal guard
  if (!templateDir.startsWith(TEMPLATES_LOCAL_DIR + sep)) {
    return NextResponse.json({ error: "Invalid template path" }, { status: 400 })
  }

  if (!existsSync(templateDir)) {
    return new NextResponse(null, { status: 404 })
  }

  try {
    rmSync(templateDir, { recursive: true, force: true })
    logger.info({ msg: "template_deleted", id })
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    logger.error({ err, id }, "Failed to delete local template")
    return NextResponse.json({ error: "Failed to delete template" }, { status: 500 })
  }
}
