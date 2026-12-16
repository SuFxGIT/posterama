// POST /api/housekeeping/trash/delete — delete trashed folders for good.
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { recordActivity } from "@/lib/activity"
import { label, plural, trashItemsBody } from "@/lib/housekeeping/api"
import { deleteForever } from "@/lib/housekeeping/trash"

export async function POST(request: Request) {
  const parsed = trashItemsBody.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "expected {items: [{batch, lib, folder}]}" }, { status: 400 })
  const removed = deleteForever(parsed.data.items)
  if (removed) {
    recordActivity({
      kind: "housekeeping",
      summary: `Deleted ${plural(removed, "folder")} from the trash for good`,
      items: parsed.data.items.map((it) => ({ title: label(it), result: "deleted" as const })),
      trigger: "Housekeeping",
    })
  }
  return NextResponse.json({ removed })
}
