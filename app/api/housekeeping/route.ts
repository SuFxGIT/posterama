// GET /api/housekeeping — asset folders nothing uses, for the Housekeeping review.
// ?folder=<id> limits it to one asset folder; ?fresh=1 re-reads Plex.
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { listCandidates } from "@/lib/housekeeping"
import { RETENTION_DAYS, trashAvailable, trashDir } from "@/lib/housekeeping/trash"

export async function GET(request: Request) {
  const url = new URL(request.url)
  const result = await listCandidates({
    folderId: url.searchParams.get("folder") ?? undefined,
    fresh: url.searchParams.get("fresh") === "1",
  })
  const counts: Record<string, number> = {}
  for (const it of result.items) counts[it.reason] = (counts[it.reason] ?? 0) + 1
  return NextResponse.json({
    ...result,
    counts,
    trash: { available: trashAvailable(), path: trashDir(), retentionDays: RETENTION_DAYS },
  })
}
