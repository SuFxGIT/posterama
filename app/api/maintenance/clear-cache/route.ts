export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { readdirSync, statSync, unlinkSync } from "fs"
import { join } from "path"

import { THUMBS_DIR } from "@/lib/constants"
import { logger } from "@/lib/logger"

export async function POST() {
  try {
    let entries: string[]
    try {
      entries = readdirSync(THUMBS_DIR)
    } catch {
      logger.debug({ msg: "cache_clear_thumbs_dir_missing" })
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
      } catch (err) {
        logger.warn({ msg: "cache_clear_file_skipped", file: entry, err: err instanceof Error ? err.message : String(err) })
      }
    }

    return NextResponse.json({ deleted })
  } catch (err) {
    logger.error({ msg: "cache_clear_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to clear cache" }, { status: 500 })
  }
}
