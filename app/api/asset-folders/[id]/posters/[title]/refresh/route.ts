export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { refreshCardData, TmdbConfigError, TmdbUpstreamError } from "@/lib/media-refresh"
import { logger } from "@/lib/logger"

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string; title: string }> }
) {
  const { id, title } = await params

  try {
    await refreshCardData(id, title, true)
    logger.info({ msg: "poster_refreshed", folderId: id, title })
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    if (err instanceof Error) {
      if (err instanceof TmdbConfigError) return new NextResponse(null, { status: 422 })
      if (err instanceof TmdbUpstreamError) return new NextResponse(null, { status: 502 })
      if (err.message === "NOT_FOUND") return new NextResponse(null, { status: 404 })
      if (err.message === "INVALID_PATH")
        return new NextResponse(null, { status: (err as unknown as { status: number }).status })
    }
    logger.error({
      msg: "refresh_card_failed",
      folderId: id,
      err: err instanceof Error ? err.message : String(err),
    })
    return new NextResponse(null, { status: 500 })
  }
}
