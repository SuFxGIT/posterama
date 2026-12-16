// POST /api/housekeeping/trash/restore — move trashed folders back (never overwrites).
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { recordActivity } from "@/lib/activity"
import { libPaths } from "@/lib/housekeeping"
import { label, plural, trashItemsBody } from "@/lib/housekeeping/api"
import { restore } from "@/lib/housekeeping/trash"

export async function POST(request: Request) {
  const parsed = trashItemsBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "expected {items: [{batch, lib, folder}]}" }, { status: 400 })
  const { restored, failed } = restore(libPaths(), parsed.data.items)
  if (restored.length) {
    recordActivity({
      kind: "housekeeping",
      summary: `Restored ${plural(restored.length, "asset folder")} from the trash`,
      items: restored.map((r) => ({ title: label(r), result: "restored" as const })),
      trigger: "Housekeeping",
    })
  }
  if (failed.length) {
    recordActivity({
      kind: "housekeeping",
      level: "error",
      summary: `${plural(failed.length, "folder")} could not be restored`,
      items: failed.map((f) => ({ title: label(f.item as { lib: string; folder: string }), result: "failed" as const, note: f.error })),
      trigger: "Housekeeping",
    })
  }
  return NextResponse.json({ restored, failed })
}
