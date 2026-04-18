export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { join, sep } from "path"
import { existsSync, rmSync } from "fs"
import { TEMPLATES_DIR, TEMPLATES_LOCAL_DIR } from "@/lib/constants"
import { TEMPLATE_ID_REGEX } from "@/lib/template-loader"
import { logger } from "@/lib/logger"

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string[] }> }
) {
  const { id: segments } = await params
  const id = segments.join("/")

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
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    logger.error({ err, id }, "Failed to delete local template")
    return NextResponse.json({ error: "Failed to delete template" }, { status: 500 })
  }
}
