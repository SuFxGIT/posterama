export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync, rmSync } from "fs"
import { join, sep } from "path"
import { createHash } from "crypto"
import { getAssetFolderById } from "@/lib/db"

const THUMBS_DIR = process.env.THUMBS_PATH ?? "/config/thumbs"

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; title: string }> }
) {
  const { id, title } = await params

  // 1. DB lookup — folder.path comes from DB, never from the request
  const folder = getAssetFolderById(id)
  if (!folder) {
    return new NextResponse(null, { status: 404 })
  }

  // 2. Decode and sanitise title
  let decodedTitle: string
  try {
    decodedTitle = decodeURIComponent(title)
  } catch {
    return new NextResponse(null, { status: 400 })
  }

  if (decodedTitle.includes("..") || decodedTitle.includes("/") || decodedTitle.includes("\\")) {
    return new NextResponse(null, { status: 400 })
  }

  // 3. Build and verify source path stays within folder.path
  const titleDir = join(folder.path, decodedTitle)
  if (!titleDir.startsWith(folder.path + sep)) {
    return new NextResponse(null, { status: 403 })
  }

  // 4. Delete title directory and thumb cache
  try {
    rmSync(titleDir, { recursive: true, force: true })

    const hash = createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)
    const cachePath = join(THUMBS_DIR, `${id}_${hash}.webp`)
    if (existsSync(cachePath)) {
      rmSync(cachePath)
    }
  } catch {
    return new NextResponse(null, { status: 500 })
  }

  return new NextResponse(null, { status: 204 })
}
