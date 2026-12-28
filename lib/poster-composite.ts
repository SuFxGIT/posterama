// lib/poster-composite.ts — server-only
import { execFile as execFileCb } from "child_process"
import { promisify } from "util"
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "fs"
import sharp from "sharp"
import { join, sep } from "path"
import { THUMBS_DIR, TMDB_IMAGE_BASE, UPLOAD_FILE_PREFIX, TEMPLATES_DIR } from "@/lib/constants"
import { logger } from "@/lib/logger"
import { loadTemplate } from "@/lib/template-loader"
import { buildTemplateContext, type MetadataOverrides } from "@/lib/template-context"
import { runTemplate } from "@/lib/template-engine"
import type { MediaItem, PlexCollection } from "@/lib/schema"

const execFile = promisify(execFileCb)

export type ImageSource =
  | { kind: "tmdb"; path: string }   // TMDB path e.g. "/abc.jpg" — downloaded from CDN
  | { kind: "local"; key: string }   // _upload_ key already saved in THUMBS_DIR
  | { kind: "file"; path: string }   // server-side only: absolute path resolved by Posterama itself, never from a request

export type CompositeParams = {
  image: ImageSource
  logo?: ImageSource
  /** When set, the base image (before the template) is copied here too. */
  baseOut?: string
  outPath: string
  templateId?: string
  mediaItem?: MediaItem | null
  collection?: PlexCollection | null
  seasonNumber?: number | null
  stepOverrides?: Record<string, boolean>
  collectionMemberCount?: number | null
  fallbackMediaType?: "movie" | "tv" | null
  metadataOverrides?: MetadataOverrides
}

// ImageMagick's packaged policy refuses images wider or taller than 16k pixels, without
// saying so ("image sequence is required"). Some TMDB logos are 32k pixels wide.
export const MAX_IMAGE_SIDE = 8000

/** Writes an image to `dest`, scaled to fit MAX_IMAGE_SIDE when bigger. Format follows dest's extension. */
export async function writeImageForImageMagick(buf: Buffer, dest: string): Promise<void> {
  const { width = 0, height = 0 } = await sharp(buf, { limitInputPixels: false }).metadata()
  if (width <= MAX_IMAGE_SIDE && height <= MAX_IMAGE_SIDE) {
    writeFileSync(dest, buf)
    return
  }
  logger.info({ msg: "poster_composite_image_scaled", dest, width, height })
  await sharp(buf, { limitInputPixels: false })
    .resize(MAX_IMAGE_SIDE, MAX_IMAGE_SIDE, { fit: "inside" })
    .toFile(dest)
}

async function downloadTo(url: string, dest: string): Promise<void> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`)
  await writeImageForImageMagick(Buffer.from(await res.arrayBuffer()), dest)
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

/** Local path of an image source; TMDB images are downloaded to `downloadPath`. */
async function resolveImage(source: ImageSource, downloadPath: string): Promise<string> {
  switch (source.kind) {
    case "tmdb":
      await downloadTo(TMDB_IMAGE_BASE + source.path, downloadPath)
      return downloadPath
    case "local":
      return validateLocalKey(source.key)
    case "file":
      return source.path
  }
}

export async function posterComposite(params: CompositeParams): Promise<void> {
  const {
    image, logo, outPath, baseOut,
    templateId, mediaItem, collection, seasonNumber, stepOverrides, collectionMemberCount,
    fallbackMediaType, metadataOverrides,
  } = params
  const tempDir = mkdtempSync(join(THUMBS_DIR, "composite-"))
  const t0 = Date.now()
  logger.debug({ msg: "poster_composite_start", outPath, templateId: templateId ?? null, hasLogo: !!logo })
  try {
    // Resolve base image
    const basePath = await resolveImage(image, join(tempDir, "base.jpg"))
    if (baseOut) copyFileSync(basePath, baseOut)
    const logoPath = logo ? await resolveImage(logo, join(tempDir, "logo.png")) : undefined

    let args: string[]

    if (templateId) {
      const templateDir = join(TEMPLATES_DIR, templateId)
      const template = await loadTemplate(templateId)
      const context = buildTemplateContext({
        templateDir,
        mediaItem: mediaItem ?? null,
        collection: collection ?? null,
        logoPath: logoPath ?? null,
        seasonNumber: seasonNumber ?? null,
        collectionMemberCount: collectionMemberCount ?? null,
        fallbackMediaType,
        metadataOverrides,
      })
      const engineArgs = await runTemplate(template, context, basePath, stepOverrides)
      args = [...engineArgs, "-quality", "95", "-strip", outPath]
    } else {
      // Hardcoded fallback (no template)
      args = [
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
    }

    await execFile("convert", args)
    logger.debug({ msg: "poster_composite_ok", outPath, ms: Date.now() - t0 })
  } catch (err) {
    logger.error({ msg: "poster_composite_failed", outPath, err: err instanceof Error ? err.message : String(err) })
    throw err
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true })
    } catch (e) {
      logger.warn({ msg: "poster_composite_tempdir_cleanup_failed", tempDir, err: String(e) })
    }
  }
}
