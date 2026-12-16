// POST /api/housekeeping/merge — move misplaced posters into the folder Kometa reads.
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { recordActivity } from "@/lib/activity"
import { currentCandidates, libPaths } from "@/lib/housekeeping"
import { itemsBody, label, plural } from "@/lib/housekeeping/api"
import { merge } from "@/lib/housekeeping/trash"

export async function POST(request: Request) {
  const parsed = itemsBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "expected {items: [{lib, folder}]}" }, { status: 400 })
  const { merged, failed } = merge(libPaths(), parsed.data.items, await currentCandidates())
  if (merged.length) {
    recordActivity({
      kind: "housekeeping",
      summary: `Merged posters into ${plural(merged.length, "folder")} Kometa reads`,
      items: merged.map((m) => ({ title: label(m), result: "merged" as const, note: `from ${m.from}` })),
      trigger: "Housekeeping",
    })
  }
  if (failed.length) {
    recordActivity({
      kind: "housekeeping",
      level: "error",
      summary: `${plural(failed.length, "merge")} failed`,
      items: failed.map((f) => ({ title: label(f.item as { lib: string; folder: string }), result: "failed" as const, note: f.error })),
      trigger: "Housekeeping",
    })
  }
  return NextResponse.json({ merged, failed })
}
