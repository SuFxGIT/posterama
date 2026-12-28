// lib/poster-files.ts — server-only. Writing poster files into asset folders,
// keeping the original of anything Posterama overwrites.
import { copyFileSync, existsSync, mkdirSync, openSync, readSync, closeSync, readdirSync, rmSync, unlinkSync } from "fs"
import { join } from "path"
import { BASES_DIR, ORIGINALS_DIR } from "@/lib/constants"
import { POSTER_FILENAMES } from "@/lib/posters"
import { seasonFileRe, seasonThumbCachePath, thumbCachePath } from "@/lib/thumbnails"
import { logger } from "@/lib/logger"

function listFiles(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** The poster file Kometa reads in a title folder (poster.jpg first), or null. */
export function findPosterFile(titleDir: string): string | null {
  const files = listFiles(titleDir)
  const name = POSTER_FILENAMES.find((n) => files.includes(n))
  return name ? join(titleDir, name) : null
}

/** A season's poster file in a title folder (Season01.png, Season1.jpg…), or null. */
export function findSeasonFile(titleDir: string, seasonNumber: number): string | null {
  const re = seasonFileRe(seasonNumber)
  const name = listFiles(titleDir).find((f) => re.test(f))
  return name ? join(titleDir, name) : null
}

/** Season numbers that have a poster file in a title folder, ascending. */
export function seasonFilesOnDisk(titleDir: string): number[] {
  const nums = new Set<number>()
  for (const f of listFiles(titleDir)) {
    const m = /^Season(\d+)\.(png|jpe?g|webp)$/i.exec(f)
    if (m) nums.add(Number(m[1]))
  }
  return [...nums].sort((a, b) => a - b)
}

/** The saved original of a season poster, or null if Posterama never replaced it. */
export function findOriginalSeasonPoster(folderId: string, dirTitle: string, seasonNumber: number): string | null {
  return findSeasonFile(originalsDir(folderId, dirTitle), seasonNumber)
}

function originalsDir(folderId: string, dirTitle: string): string {
  return join(ORIGINALS_DIR, folderId, dirTitle)
}

/** The saved original of a title's main poster, or null if Posterama never replaced it. */
export function findOriginalPoster(folderId: string, dirTitle: string): string | null {
  const dir = originalsDir(folderId, dirTitle)
  const files = listFiles(dir)
  const name = POSTER_FILENAMES.find((n) => files.includes(n))
  return name ? join(dir, name) : null
}

/** dirTitles in a folder whose main poster has a saved original. One readdir per title with originals. */
export function titlesWithOriginal(folderId: string): Set<string> {
  const root = join(ORIGINALS_DIR, folderId)
  return new Set(listFiles(root).filter((t) => findOriginalPoster(folderId, t) !== null))
}

function basesDir(folderId: string, dirTitle: string): string {
  return join(BASES_DIR, folderId, dirTitle)
}

/** "poster" or "Season01": the slot a base image is kept under. */
function baseSlot(seasonNumber?: number): string {
  return seasonNumber === undefined ? "poster" : `Season${String(seasonNumber).padStart(2, "0")}`
}

/** The clean image behind the poster Posterama last saved in that slot, or null. */
export function findBasePoster(folderId: string, dirTitle: string, seasonNumber?: number): string | null {
  const dir = basesDir(folderId, dirTitle)
  const slot = baseSlot(seasonNumber)
  const name = listFiles(dir).find((f) => f.startsWith(slot + "."))
  return name ? join(dir, name) : null
}

/** File extension from the first bytes of an image (jpg, png, webp), "img" if unknown. */
function imageExt(path: string): string {
  const buf = Buffer.alloc(12)
  const fd = openSync(path, "r")
  try { readSync(fd, buf, 0, 12, 0) } finally { closeSync(fd) }
  if (buf[0] === 0xff && buf[1] === 0xd8) return "jpg"
  if (buf[0] === 0x89 && buf.toString("ascii", 1, 4) === "PNG") return "png"
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp"
  return "img"
}

/** Records (or, without basePath, forgets) the clean image behind a slot's poster. */
function keepBase(folderId: string, dirTitle: string, basePath: string | undefined, seasonNumber?: number): void {
  const dir = basesDir(folderId, dirTitle)
  const slot = baseSlot(seasonNumber)
  const ext = basePath ? imageExt(basePath) : null
  // Copy first, then drop the old file, so an existing base is never lost on a failed copy.
  if (basePath && ext) {
    mkdirSync(dir, { recursive: true })
    const tmp = join(dir, `.${slot}.${ext}.tmp`)
    copyFileSync(basePath, tmp)
    for (const f of listFiles(dir)) if (f.startsWith(slot + ".")) rmSync(join(dir, f), { force: true })
    copyFileSync(tmp, join(dir, `${slot}.${ext}`))
    rmSync(tmp, { force: true })
  } else {
    for (const f of listFiles(dir)) if (f.startsWith(slot + ".")) rmSync(join(dir, f), { force: true })
  }
}

function bustThumb(folderId: string, dirTitle: string, seasonNumber?: number): void {
  const cache = seasonNumber !== undefined
    ? seasonThumbCachePath(folderId, dirTitle, seasonNumber)
    : thumbCachePath(folderId, dirTitle)
  try {
    if (existsSync(cache)) unlinkSync(cache)
  } catch (err) {
    logger.warn({ msg: "thumb_cache_bust_failed", cache, err: String(err) })
  }
}

/**
 * Writes `srcPath` as the title's poster (or SeasonNN poster), replacing the file Kometa
 * already reads so no duplicate appears. The first time a file is replaced, it is copied
 * to ORIGINALS_DIR; later saves never touch that copy.
 */
export function savePoster(opts: {
  folderId: string
  dirTitle: string
  titleDir: string
  srcPath: string
  /** The clean image the poster was made from; kept so "Current poster" can reuse it. */
  basePath?: string
  seasonNumber?: number
}): string {
  const { folderId, dirTitle, titleDir, srcPath, basePath, seasonNumber } = opts
  const files = listFiles(titleDir)
  const existing = seasonNumber !== undefined
    ? files.find((f) => seasonFileRe(seasonNumber).test(f))
    : POSTER_FILENAMES.find((n) => files.includes(n))
  const fileName = existing
    ?? (seasonNumber !== undefined ? `Season${String(seasonNumber).padStart(2, "0")}.png` : "poster.png")
  const dest = join(titleDir, fileName)

  if (existing) {
    const keepDir = originalsDir(folderId, dirTitle)
    const kept = join(keepDir, fileName)
    if (!existsSync(kept)) {
      mkdirSync(keepDir, { recursive: true })
      copyFileSync(dest, kept)
      logger.info({ msg: "poster_original_kept", folderId, title: dirTitle, file: fileName })
    }
  }

  copyFileSync(srcPath, dest)
  try {
    keepBase(folderId, dirTitle, basePath && existsSync(basePath) ? basePath : undefined, seasonNumber)
  } catch (err) {
    logger.warn({ msg: "poster_base_keep_failed", folderId, title: dirTitle, err: String(err) })
  }
  bustThumb(folderId, dirTitle, seasonNumber)
  logger.info({ msg: "poster_saved", folderId, title: dirTitle, dest, ...(seasonNumber !== undefined ? { seasonNumber } : {}) })
  return dest
}

/**
 * Puts every kept original back (main poster and season posters) and forgets them.
 * Returns the number of files restored.
 */
export function restoreOriginals(opts: { folderId: string; dirTitle: string; titleDir: string }): number {
  const { folderId, dirTitle, titleDir } = opts
  const keepDir = originalsDir(folderId, dirTitle)
  const kept = listFiles(keepDir)
  for (const name of kept) {
    copyFileSync(join(keepDir, name), join(titleDir, name))
    const season = /^Season0*(\d+)\./i.exec(name)
    bustThumb(folderId, dirTitle, season ? Number(season[1]) : undefined)
  }
  rmSync(keepDir, { recursive: true, force: true })
  // The restored posters are their own clean images again.
  rmSync(basesDir(folderId, dirTitle), { recursive: true, force: true })
  if (kept.length) logger.info({ msg: "poster_originals_restored", folderId, title: dirTitle, files: kept })
  return kept.length
}
