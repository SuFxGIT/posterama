// GET /api/housekeeping/trash — what's in the trash. POST — move candidates there.
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { recordActivity } from "@/lib/activity"
import { currentCandidates, libPaths } from "@/lib/housekeeping"
import { itemsBody, label, plural } from "@/lib/housekeeping/api"
import { CleanupError, listTrash, moveToTrash, RETENTION_DAYS, trashAvailable, trashDir } from "@/lib/housekeeping/trash"

export function GET() {
  return NextResponse.json({
    items: listTrash(),
    trash: { available: trashAvailable(), path: trashDir(), retentionDays: RETENTION_DAYS },
  })
}

export async function POST(request: Request) {
  const parsed = itemsBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "expected {items: [{lib, folder}]}" }, { status: 400 })
  try {
    const { moved, failed } = moveToTrash(libPaths(), parsed.data.items, await currentCandidates())
    if (moved.length) {
      recordActivity({
        kind: "housekeeping",
        summary: `Moved ${plural(moved.length, "asset folder")} to the trash`,
        items: moved.map((m) => ({ title: label(m), result: "trashed" as const })),
        trigger: "Housekeeping",
      })
    }
    if (failed.length) {
      recordActivity({
        kind: "housekeeping",
        level: "error",
        summary: `${plural(failed.length, "folder")} could not be moved to the trash`,
        items: failed.map((f) => ({ title: label(f.item as { lib: string; folder: string }), result: "failed" as const, note: f.error })),
        trigger: "Housekeeping",
      })
    }
    return NextResponse.json({ moved, failed })
  } catch (err) {
    if (err instanceof CleanupError) return NextResponse.json({ error: err.message }, { status: 409 })
    throw err
  }
}
