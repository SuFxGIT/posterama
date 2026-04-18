// lib/poster-composite.ts — server-only
import { execFile as execFileCb } from "child_process"
import { promisify } from "util"
import { mkdtempSync, rmSync, writeFileSync } from "fs"
import { join, sep } from "path"
import { THUMBS_DIR, TMDB_IMAGE_BASE, UPLOAD_FILE_PREFIX } from "@/lib/constants"
import { logger } from "@/lib/logger"

const execFile = promisify(execFileCb)

export type ImageSource =
  | { kind: "tmdb"; path: string }   // TMDB path e.g. "/abc.jpg" — downloaded from CDN
  | { kind: "local"; key: string }   // _upload_ key already saved in THUMBS_DIR

export type CompositeParams = {
  image: ImageSource
  logo?: ImageSource
  outPath: string
}

async function downloadTo(url: string, dest: string): Promise<void> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  writeFileSync(dest, buf)
}

function validateLocalKey(key: string): string {
  if (!key.startsWith(UPLOAD_FILE_PREFIX)) {
    throw new Error(`Invalid upload key: must start with ${UPLOAD_FILE_PREFIX}`)
  }
  if (key.includes("/") || key.includes("\\") || key.includes("..")) {
    throw new Error("Invalid upload key: path traversal detected")
  }
  const resolved = join(THUMBS_DIR, key)
  if (!resolved.startsWith(THUMBS_DIR + sep)) {
    throw new Error("Invalid upload key: escapes THUMBS_DIR")
  }
  return resolved
}

export async function posterComposite(params: CompositeParams): Promise<void> {
  const { image, logo, outPath } = params
  const tempDir = mkdtempSync(join(THUMBS_DIR, "composite-"))

  try {
    // Resolve base image
    let basePath: string
    if (image.kind === "tmdb") {
      basePath = join(tempDir, "base.jpg")
      await downloadTo(TMDB_IMAGE_BASE + image.path, basePath)
    } else {
      basePath = validateLocalKey(image.key)
    }

    // Resolve logo (optional)
    let logoPath: string | undefined
    if (logo) {
      if (logo.kind === "tmdb") {
        logoPath = join(tempDir, "logo.png")
        await downloadTo(TMDB_IMAGE_BASE + logo.path, logoPath)
      } else {
        logoPath = validateLocalKey(logo.key)
      }
    }

    // Build ImageMagick args — each token is a separate array element (no shell injection)
    const args: string[] = [
      basePath,
      "-resize", "1000x1500^",
      "-gravity", "Center",
      "-extent", "1000x1500",
      "+repage",
      ...(logoPath ? [
        "(",
        logoPath,
        "-resize", "700x300",
        ")",
        "-gravity", "Center",
        "-composite",
      ] : []),
      "-quality", "95",
      "-strip",
      outPath,
    ]

    await execFile("convert", args)
    logger.debug({ msg: "poster_composite_ok", outPath })
  } catch (err) {
    logger.error({ msg: "poster_composite_failed", outPath, err: err instanceof Error ? err.message : String(err) })
    try { rmSync(tempDir, { recursive: true, force: true }) } catch (e) {
      logger.warn({ msg: "poster_composite_tempdir_cleanup_failed", tempDir, err: String(e) })
    }
    throw err
  }

  try {
    rmSync(tempDir, { recursive: true, force: true })
  } catch (e) {
    logger.warn({ msg: "poster_composite_tempdir_cleanup_failed", tempDir, err: String(e) })
  }
}
