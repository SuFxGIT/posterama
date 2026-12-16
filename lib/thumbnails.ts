// lib/thumbnails.ts — server-only
import { readdirSync, statSync, unlinkSync, utimesSync, type Stats } from "fs"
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

/** Private: 16-char SHA-256 prefix of the decoded title used as the cache filename key. */
function titleHash(decodedTitle: string): string {
  return createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)
}

/**
 * Returns the deterministic WebP cache path for a given folder + decoded title.
 * Uses a 16-char SHA-256 prefix of the decoded title as the filename key.
 */
export function thumbCachePath(folderId: string, decodedTitle: string): string {
  return join(THUMBS_DIR, `${folderId}_${titleHash(decodedTitle)}.webp`)
}

/**
 * Returns the deterministic WebP cache path for a season poster.
 * Key format: {folderId}_{titleHash}_s{n}.webp — avoids collision with the main poster thumb.
 */
export function seasonThumbCachePath(
  folderId: string,
  decodedTitle: string,
  seasonNumber: number
): string {
  return join(THUMBS_DIR, `${folderId}_${titleHash(decodedTitle)}_s${seasonNumber}.webp`)
}

/** Matches a season poster filename for the given season number, including zero-padded variants (e.g. Season01.jpg). */
export function seasonFileRe(seasonNumber: number): RegExp {
  // "\\." in the template string: a literal dot (a bare "\." became "." and matched any
  // character, so season 0 also matched Season01.png and season 1 Season10.png)
  return new RegExp(`^Season0*${seasonNumber}\\.`, "i")
}

/**
 * A cached thumbnail is stamped with its source file's mtime, so it is fresh only while
 * the two match. "Source newer than cache" was not enough: switching the asset folder to
 * a copy with older files (or restoring an older poster) kept serving the old thumbnail.
 */
export function thumbIsFresh(cachePath: string, source: Stats): boolean {
  try {
    return Math.abs(statSync(cachePath).mtimeMs - source.mtimeMs) < 1
  } catch {
    return false
  }
}

/** Stamps a freshly written thumbnail with its source's mtime (see thumbIsFresh). */
export function stampThumb(cachePath: string, source: Stats): void {
  utimesSync(cachePath, new Date(), source.mtimeMs / 1000)
}

/** Versioned thumb URLs (?v=) never change; unversioned ones must be revalidated. */
export function thumbCacheControl(request: Request): string {
  return new URL(request.url).searchParams.has("v")
    ? "public, max-age=31536000, immutable"
    : "no-cache"
}
