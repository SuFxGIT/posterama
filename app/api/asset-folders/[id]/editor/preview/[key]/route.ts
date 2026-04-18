// app/api/asset-folders/[id]/editor/preview/[key]/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync, readFileSync } from "fs"
import { join, sep } from "path"
import { THUMBS_DIR, PREVIEW_FILE_PREFIX } from "@/lib/constants"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; key: string }> }
) {
  const { key } = await params

  if (!key.startsWith(PREVIEW_FILE_PREFIX)) {
    return new NextResponse(null, { status: 400 })
  }
  if (key.includes("/") || key.includes("\\")) {
    return new NextResponse(null, { status: 400 })
  }

  const filePath = join(THUMBS_DIR, key + ".png")
  if (!filePath.startsWith(THUMBS_DIR + sep)) {
    return new NextResponse(null, { status: 403 })
  }
  if (!existsSync(filePath)) {
    return new NextResponse(null, { status: 404 })
  }

  const data = readFileSync(filePath)
  return new NextResponse(data, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "no-store",
    },
  })
}
