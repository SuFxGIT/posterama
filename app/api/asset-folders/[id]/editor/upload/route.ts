// app/api/asset-folders/[id]/editor/upload/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { writeFileSync } from "fs"
import { join } from "path"
import { nanoid } from "nanoid"
import { getAssetFolderById } from "@/lib/db"
import { THUMBS_DIR, UPLOAD_FILE_PREFIX } from "@/lib/constants"
import { logger } from "@/lib/logger"

const ALLOWED_MIMES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
}
const MAX_BYTES = 20 * 1024 * 1024 // 20 MB

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params

  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  let formData: FormData
  try {
    formData = await request.formData()
  } catch {
    return NextResponse.json({ error: "Invalid multipart body" }, { status: 400 })
  }

  const file = formData.get("file")
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "file field is required" }, { status: 400 })
  }

  const ext = ALLOWED_MIMES[file.type]
  if (!ext) {
    return NextResponse.json({ error: "Unsupported file type" }, { status: 400 })
  }

  const bytes = await file.arrayBuffer()
  if (bytes.byteLength > MAX_BYTES) {
    return NextResponse.json({ error: "File too large (max 20 MB)" }, { status: 413 })
  }

  const uploadKey = `${UPLOAD_FILE_PREFIX}${nanoid(10)}.${ext}`
  const destPath = join(THUMBS_DIR, uploadKey)

  try {
    writeFileSync(destPath, Buffer.from(bytes))
    logger.debug({ msg: "upload_saved", folderId: id, uploadKey })
  } catch (err) {
    logger.error({ msg: "upload_write_failed", folderId: id, err: err instanceof Error ? err.message : String(err) })
    return new NextResponse(null, { status: 500 })
  }

  return NextResponse.json({ uploadKey })
}
