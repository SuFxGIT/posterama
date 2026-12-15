// lib/bulk-render.ts — server-only. Renders a template onto one title without the
// editor: picks the base image and logo automatically.
import type { AssetFolder } from "@/lib/schema"
import { getSettings } from "@/lib/db"
import { posterComposite, type ImageSource } from "@/lib/poster-composite"
import { findOriginalPoster, findPosterFile } from "@/lib/poster-files"
import { resolveRenderContext } from "@/lib/render-context"
import { fetchTmdbImages, type TmdbImagesResponse } from "@/lib/tmdb-images"
import { logger } from "@/lib/logger"

/** "tmdb": the best-voted textless TMDB poster; "original": the poster as it was before Posterama changed it. */
export type StartFrom = "tmdb" | "original"

export type BulkRenderResult = {
  /** What the base image actually was ("original" also covers an untouched current poster). */
  base: "tmdb" | "original"
  logo: boolean
}

export class BulkSkip extends Error {}

/** Best textless poster, and the best English logo (else a language-less one). */
export function pickImages(images: TmdbImagesResponse): { poster: string | null; logo: string | null } {
  const poster = images.posters.find((i) => i.isoLang === null)?.filePath ?? null
  const logo = (images.logos.find((i) => i.isoLang === "en") ?? images.logos.find((i) => i.isoLang === null))?.filePath ?? null
  return { poster, logo }
}

export async function renderForTitle(opts: {
  folder: AssetFolder
  dirTitle: string
  titleDir: string
  templateId: string
  startFrom: StartFrom
  withLogo: boolean
  outPath: string
}): Promise<BulkRenderResult> {
  const { folder, dirTitle, titleDir, templateId, startFrom, withLogo, outPath } = opts
  const ctx = resolveRenderContext(folder.id, dirTitle)
  const apiKey = getSettings()?.tmdbApiKey ?? ""

  // TMDB images: the title's own, or a linked TMDB collection's (collections have no logos)
  let images: TmdbImagesResponse | null = null
  const tmdbTarget = ctx.match
    ? { kind: ctx.match.mediaType, id: ctx.match.tmdbId }
    : ctx.collection?.tmdbId != null
      ? { kind: "collection" as const, id: ctx.collection.tmdbId }
      : null
  if (apiKey && tmdbTarget && (startFrom === "tmdb" || withLogo)) {
    try {
      images = await fetchTmdbImages(tmdbTarget.kind, tmdbTarget.id, apiKey)
    } catch (err) {
      logger.warn({ msg: "bulk_tmdb_images_failed", folderId: folder.id, title: dirTitle, err: String(err) })
    }
  }
  const picked = images ? pickImages(images) : { poster: null, logo: null }

  // Base image: textless TMDB poster when asked and available, else the original poster
  let image: ImageSource
  let base: BulkRenderResult["base"]
  if (startFrom === "tmdb" && picked.poster) {
    image = { kind: "tmdb", path: picked.poster }
    base = "tmdb"
  } else {
    const file = findOriginalPoster(folder.id, dirTitle) ?? findPosterFile(titleDir)
    if (!file) throw new BulkSkip(startFrom === "tmdb" ? "No textless TMDB poster and no poster on disk" : "No poster on disk")
    image = { kind: "file", path: file }
    base = "original"
  }

  const logo: ImageSource | undefined = withLogo && picked.logo ? { kind: "tmdb", path: picked.logo } : undefined

  await posterComposite({
    image,
    logo,
    outPath,
    templateId,
    mediaItem: ctx.mediaItem,
    collection: ctx.collection,
    collectionMemberCount: ctx.collectionMemberCount,
    fallbackMediaType: folder.type === "collection" ? null : folder.type,
  })
  return { base, logo: !!logo }
}
