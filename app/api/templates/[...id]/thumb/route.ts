export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { join } from "path"
import { readFile } from "fs/promises"
import { TEMPLATES_DIR } from "@/lib/constants"
import { TEMPLATE_ID_REGEX } from "@/lib/template-loader"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string[] }> }
) {
  const { id: segments } = await params
  const id = segments.join("/")

  if (!TEMPLATE_ID_REGEX.test(id)) {
    return new NextResponse(null, { status: 404 })
  }

  const thumbPath = join(TEMPLATES_DIR, id, "resources", "metadata", "thumb.png")
  let data: Buffer
  try {
    data = await readFile(thumbPath)
  } catch {
    return new NextResponse(null, { status: 404 })
  }

  const ab = new ArrayBuffer(data.byteLength)
  new Uint8Array(ab).set(data)
  return new NextResponse(ab, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "no-store",
    },
  })
}
