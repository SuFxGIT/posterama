export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync, readFileSync } from "fs"
import { join, extname } from "path"
import { getAssetFolderById } from "@/lib/db"
import { POSTER_FILENAMES } from "@/lib/posters"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { findSeasonFile } from "@/lib/poster-files"

const EXT_TO_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
}

// GET …/posters/<title>/image[?season=N] — the poster file as it is now (a season's with ?season)
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string; title: string }> }
) {
  const { id, title } = await params

  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  const sanitized = sanitizeTitlePath(title, folder.path)
  if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
  const { titleDir } = sanitized

  const seasonParam = new URL(request.url).searchParams.get("season")
  let sourcePath: string | null
  if (seasonParam !== null) {
    if (!/^\d{1,3}$/.test(seasonParam)) return new NextResponse(null, { status: 400 })
    sourcePath = findSeasonFile(titleDir, Number(seasonParam))
  } else {
    const posterFilename = POSTER_FILENAMES.find((name) => existsSync(join(titleDir, name)))
    sourcePath = posterFilename ? join(titleDir, posterFilename) : null
  }
  if (!sourcePath) return new NextResponse(null, { status: 404 })

  const mime = EXT_TO_MIME[extname(sourcePath).toLowerCase()] ?? "application/octet-stream"

  const data = readFileSync(sourcePath)
  return new NextResponse(data, {
    headers: {
      "Content-Type": mime,
      "Cache-Control": "no-cache",
    },
  })
}
