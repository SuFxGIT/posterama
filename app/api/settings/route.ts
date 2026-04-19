export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { getSettings, upsertSettings } from "@/lib/db"
import { updateSettingsSchema } from "@/lib/validators"
import { logger } from "@/lib/logger"

export async function GET() {
  try {
    const row = getSettings()
    return NextResponse.json(
      row ?? { id: 1, tmdbApiKey: null, fanartApiKey: null, updatedAt: Date.now() }
    )
  } catch {
    return NextResponse.json({ error: "Failed to fetch settings" }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const body: unknown = await request.json()
    const parsed = updateSettingsSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }
    const row = upsertSettings(parsed.data)
    logger.info({ msg: "settings_updated", keys: Object.keys(parsed.data) })
    return NextResponse.json(row)
  } catch {
    return NextResponse.json({ error: "Failed to save settings" }, { status: 500 })
  }
}
