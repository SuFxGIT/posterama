// lib/thumbnails.ts — server-only
import { readdirSync, statSync, unlinkSync } from "fs"
import { join } from "path"
import { createHash } from "crypto"
import { THUMBS_DIR } from "@/lib/constants"
import { logger } from "@/lib/logger"

export async function clearThumbnails(
  onProgress?: (current: number, total: number) => void,
  signal?: AbortSignal
): Promise<{ deleted: number }> {
  let entries: string[]
  try {
    entries = readdirSync(THUMBS_DIR)
  } catch {
    logger.debug({ msg: "cache_clear_thumbs_dir_missing" })
    return { deleted: 0 }
  }

  // Pre-filter to files so total is accurate before deletion starts
  const files = entries.filter((e) => {
    try { return statSync(join(THUMBS_DIR, e)).isFile() } catch { return false }
  })
  onProgress?.(0, files.length)

  let deleted = 0
  for (const entry of files) {
    if (signal?.aborted) break
    const fullPath = join(THUMBS_DIR, entry)
    try {
      unlinkSync(fullPath)
      deleted++
    } catch (err) {
      logger.warn({
        msg: "cache_clear_file_skipped",
        file: entry,
        err: err instanceof Error ? err.message : String(err),
      })
    }
    onProgress?.(deleted, files.length)
  }
  return { deleted }
}

/**
 * Returns the deterministic WebP cache path for a given folder + decoded title.
 * Uses a 16-char SHA-256 prefix of the decoded title as the filename key.
 */
export function thumbCachePath(folderId: string, decodedTitle: string): string {
  const hash = createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)
  return join(THUMBS_DIR, `${folderId}_${hash}.webp`)
}
