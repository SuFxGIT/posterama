export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getCommunityThumb, isCommunityThumbUrl } from "@/lib/community-thumbs"
import { logger } from "@/lib/logger"

// GET /api/community/thumb?u=<raw.githubusercontent.com thumb.png>&v=<blob sha> — a small WebP copy.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const url = params.get("u") ?? ""
  const version = params.get("v") ?? ""
  if (!isCommunityThumbUrl(url)) return NextResponse.json({ error: "Not a template thumbnail URL" }, { status: 400 })
  try {
    const { body, fresh } = await getCommunityThumb(url, version)
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": "image/webp",
        // A stale CDN copy must not stick in the browser under the new version's URL
        "Cache-Control": !fresh ? "no-store" : version ? "public, max-age=31536000, immutable" : "public, max-age=3600",
      },
    })
  } catch (err) {
    logger.warn({ msg: "community_thumb_failed", url, err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Could not load the thumbnail" }, { status: 502 })
  }
}
