export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync, readFileSync } from "fs"
import { join, extname } from "path"
import { getAssetFolderById } from "@/lib/db"
import { POSTER_FILENAMES } from "@/lib/posters"
import { sanitizeTitlePath } from "@/lib/api-utils"

const EXT_TO_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; title: string }> }
) {
  const { id, title } = await params

  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  const sanitized = sanitizeTitlePath(title, folder.path)
  if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
  const { titleDir } = sanitized

  const posterFilename = POSTER_FILENAMES.find((name) => existsSync(join(titleDir, name)))
  if (!posterFilename) return new NextResponse(null, { status: 404 })

  const sourcePath = join(titleDir, posterFilename)
  const mime = EXT_TO_MIME[extname(posterFilename).toLowerCase()] ?? "application/octet-stream"

  const data = readFileSync(sourcePath)
  return new NextResponse(data, {
    headers: {
      "Content-Type": mime,
      "Cache-Control": "no-cache",
    },
  })
}
