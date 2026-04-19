export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { join } from "path"
import { existsSync, cpSync, mkdirSync } from "fs"
import { TEMPLATES_DIR, TEMPLATES_LOCAL_DIR } from "@/lib/constants"
import { TEMPLATE_ID_REGEX } from "@/lib/template-loader"
import { logger } from "@/lib/logger"

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const id = decodeURIComponent((await params).id)

  if (!TEMPLATE_ID_REGEX.test(id) || !id.startsWith("repos/")) {
    return NextResponse.json(
      { error: "Only repo templates can be copied to local" },
      { status: 400 }
    )
  }

  const sourceDir = join(TEMPLATES_DIR, id)
  if (!existsSync(sourceDir)) {
    return new NextResponse(null, { status: 404 })
  }

  // Derive destination name: last segment of template ID
  const baseName = id.split("/").at(-1)!
  let destName = baseName
  let counter = 2
  while (existsSync(join(TEMPLATES_LOCAL_DIR, destName))) {
    destName = `${baseName}-${counter++}`
  }

  const destDir = join(TEMPLATES_LOCAL_DIR, destName)
  try {
    mkdirSync(TEMPLATES_LOCAL_DIR, { recursive: true })
    cpSync(sourceDir, destDir, { recursive: true })
    logger.info({ msg: "template_copied_to_local", sourceId: id, localId: `local/${destName}`, destDir })
    return NextResponse.json({ localId: `local/${destName}` }, { status: 201 })
  } catch (err) {
    logger.error({ err, id, destDir }, "Failed to copy template to local")
    return NextResponse.json({ error: "Failed to copy template" }, { status: 500 })
  }
}
