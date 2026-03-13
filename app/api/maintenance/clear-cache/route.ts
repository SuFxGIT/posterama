export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { readdirSync, statSync, unlinkSync } from "fs"
import { join } from "path"

const THUMBS_DIR = process.env.THUMBS_PATH ?? "/config/thumbs"

export async function POST() {
  try {
    let entries: string[]
    try {
      entries = readdirSync(THUMBS_DIR)
    } catch {
      return NextResponse.json({ deleted: 0 })
    }

    let deleted = 0
    for (const entry of entries) {
      const fullPath = join(THUMBS_DIR, entry)
      try {
        if (statSync(fullPath).isFile()) {
          unlinkSync(fullPath)
          deleted++
        }
      } catch {
        // skip files that can't be deleted
      }
    }

    return NextResponse.json({ deleted })
  } catch {
    return NextResponse.json({ error: "Failed to clear cache" }, { status: 500 })
  }
}
