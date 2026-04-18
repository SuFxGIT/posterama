// app/api/asset-folders/[id]/editor/preview/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { join } from "path"
import { z } from "zod"
import { nanoid } from "nanoid"
import { getAssetFolderById } from "@/lib/db"
import { THUMBS_DIR, PREVIEW_FILE_PREFIX, UPLOAD_FILE_PREFIX } from "@/lib/constants"
import { posterComposite, type ImageSource } from "@/lib/poster-composite"
import { logger } from "@/lib/logger"

const imageSourceSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("tmdb"),
    path: z.string().startsWith("/"),
  }),
  z.object({
    source: z.literal("upload"),
    uploadKey: z.string()
      .startsWith(UPLOAD_FILE_PREFIX)
      .refine((k) => !k.includes("/") && !k.includes("\\"), "No separators allowed"),
  }),
])

const bodySchema = z.object({
  image: imageSourceSchema,
  logo: imageSourceSchema.optional(),
})

function toImageSource(s: z.infer<typeof imageSourceSchema>): ImageSource {
  if (s.source === "tmdb") return { kind: "tmdb", path: s.path }
  return { kind: "local", key: s.uploadKey }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params

  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  const parsed = bodySchema.safeParse(await request.json())
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  }
  const { image, logo } = parsed.data

  const previewKey = PREVIEW_FILE_PREFIX + nanoid(10)
  const outPath = join(THUMBS_DIR, previewKey + ".png")

  try {
    await posterComposite({
      image: toImageSource(image),
      logo: logo ? toImageSource(logo) : undefined,
      outPath,
    })
  } catch (err) {
    logger.error({ msg: "preview_generate_failed", folderId: id, err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Preview generation failed" }, { status: 500 })
  }

  return NextResponse.json({ previewKey })
}
