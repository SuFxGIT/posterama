export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { readFileSync } from "fs"
import { extname } from "path"
import { getAssetFolderById } from "@/lib/db"
import { resolveRenderContext } from "@/lib/render-context"
import { findCollectionLogo } from "@/lib/collection-logos"
import { sanitizeTitlePath } from "@/lib/api-utils"

// GET …/posters/<title>/collection-logo — the collection's own logo file from collection-logos
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; title: string }> }
) {
  const { id, title } = await params
  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })
  const sanitized = sanitizeTitlePath(title, folder.path)
  if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })

  const collection = resolveRenderContext(id, sanitized.decodedTitle).collection
  const path = collection ? findCollectionLogo(collection.title) : null
  if (!path) return new NextResponse(null, { status: 404 })

  return new NextResponse(readFileSync(path), {
    headers: {
      "Content-Type": extname(path).toLowerCase() === ".webp" ? "image/webp" : "image/png",
      "Cache-Control": "no-cache",
    },
  })
}
