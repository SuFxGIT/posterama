// app/api/asset-folders/[id]/editor/preview/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { join } from "path"
import { z } from "zod"
import { nanoid } from "nanoid"
import { getAssetFolderById } from "@/lib/db"
import { resolveRenderContext } from "@/lib/render-context"
import { THUMBS_DIR, PREVIEW_FILE_PREFIX, UPLOAD_FILE_PREFIX } from "@/lib/constants"
import { TEMPLATE_ID_REGEX } from "@/lib/template-loader"
import { posterComposite, type ImageSource } from "@/lib/poster-composite"
import { logger } from "@/lib/logger"
import { findCollectionLogo } from "@/lib/collection-logos"

const imageSourceSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("tmdb"),
    path: z.string().startsWith("/"),
  }),
  z.object({
    source: z.literal("upload"),
    uploadKey: z
      .string()
      .startsWith(UPLOAD_FILE_PREFIX)
      .refine((k) => !k.includes("/") && !k.includes("\\"), "No separators allowed"),
  }),
])

const bodySchema = z
  .object({
    image: imageSourceSchema,
    // "collection": the collection's own file in collection-logos, resolved here from the title
    logo: z.union([imageSourceSchema, z.object({ source: z.literal("collection") })]).optional(),
    title: z.string().optional(),
    templateId: z.string().regex(TEMPLATE_ID_REGEX).optional(),
    seasonNumber: z.number().int().min(0).optional(),
    stepOverrides: z.record(z.string(), z.boolean()).optional(),
    metadataOverrides: z.object({
      title: z.string().optional(),
      year: z.number().int().optional(),
      tagline: z.string().optional(),
      genre1: z.string().optional(),
      genre2: z.string().optional(),
      certification: z.string().optional(),
      status: z.string().optional(),
      seasonNumber: z.number().int().min(0).optional(),
      seasonName: z.string().optional(),
      seasonLabel: z.string().optional(),
      networkName: z.string().optional(),
    }).optional(),
  })
  .refine((d) => !d.templateId || !!d.title, {
    message: "title is required when templateId is set",
    path: ["title"],
  })

function toImageSource(s: z.infer<typeof imageSourceSchema>): ImageSource {
  if (s.source === "tmdb") return { kind: "tmdb", path: s.path }
  return { kind: "local", key: s.uploadKey }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params

  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  const parsed = bodySchema.safeParse(await request.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  }
  const { image, logo, title, templateId, seasonNumber, stepOverrides, metadataOverrides } = parsed.data

  // Resolve DB context for template rendering
  const { mediaItem, collection, collectionMemberCount } = templateId && title
    ? resolveRenderContext(id, title)
    : { mediaItem: null, collection: null, collectionMemberCount: null }

  let logoSource: ImageSource | undefined
  if (logo?.source === "collection") {
    const own = title ? resolveRenderContext(id, title).collection : null
    const path = own ? findCollectionLogo(own.title) : null
    if (!path) return NextResponse.json({ error: "This collection has no logo file" }, { status: 400 })
    logoSource = { kind: "file", path }
  } else if (logo) {
    logoSource = toImageSource(logo)
  }

  const previewKey = PREVIEW_FILE_PREFIX + nanoid(10)
  const outPath = join(THUMBS_DIR, previewKey + ".png")
  const t0 = Date.now()
  logger.debug({ msg: "preview_generate_start", folderId: id, title: title ?? null, templateId: templateId ?? null })

  try {
    await posterComposite({
      image: toImageSource(image),
      logo: logoSource,
      outPath,
      // Kept beside the preview so Save can record what the poster was made from
      baseOut: join(THUMBS_DIR, previewKey + ".base"),
      templateId,
      mediaItem,
      collection,
      seasonNumber,
      stepOverrides,
      collectionMemberCount,
      fallbackMediaType: folder.type === "collection" ? null : folder.type,
      metadataOverrides,
    })
  } catch (err) {
    logger.error({
      msg: "preview_generate_failed",
      folderId: id,
      err: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json({ error: "Preview generation failed" }, { status: 500 })
  }

  logger.debug({ msg: "preview_generate_ok", folderId: id, previewKey, ms: Date.now() - t0 })
  return NextResponse.json({ previewKey })
}
