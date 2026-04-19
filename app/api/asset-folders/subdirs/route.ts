export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { readdirSync, statSync } from "fs"
import { join } from "path"
import { ASSETS_ROOT } from "@/lib/constants"
import { logger } from "@/lib/logger"

export async function GET() {
  try {
    const entries = readdirSync(ASSETS_ROOT)
    const subdirs = entries
      .filter((name) => {
        try {
          return statSync(join(ASSETS_ROOT, name)).isDirectory()
        } catch {
          return false
        }
      })
      .map((name) => ({ name, path: join(ASSETS_ROOT, name) }))

    return NextResponse.json(subdirs)
  } catch (err) {
    logger.warn({ msg: "subdirs_scan_failed", assetsRoot: ASSETS_ROOT, err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json([])
  }
}
