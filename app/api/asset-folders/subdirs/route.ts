export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { readdirSync, statSync } from "fs"
import { join } from "path"

const ASSETS_ROOT = process.env.ASSETS_PATH ?? "/assets"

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
  } catch {
    return NextResponse.json([])
  }
}
