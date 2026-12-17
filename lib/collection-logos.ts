import { readdirSync } from "fs"
import { extname, join } from "path"
import { COLLECTION_LOGOS_DIR } from "@/lib/constants"

const LOGO_EXTS = new Set([".png", ".webp"])

/**
 * A logo file for a collection, named after it: "A24.png" for A24. The name is matched
 * case-insensitively against the folder's listing (never joined from the title, so a
 * title can't point outside the folder). Null when there is none.
 */
export function findCollectionLogo(title: string, dir: string = COLLECTION_LOGOS_DIR): string | null {
  let files: string[]
  try {
    files = readdirSync(dir)
  } catch {
    return null
  }
  const want = title.trim().toLowerCase()
  const hit = files.find((f) => {
    const ext = extname(f).toLowerCase()
    return LOGO_EXTS.has(ext) && f.slice(0, -ext.length).trim().toLowerCase() === want
  })
  return hit ? join(dir, hit) : null
}
