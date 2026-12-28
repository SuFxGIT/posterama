// app/api/asset-folders/[id]/bulk-jobs/route.ts — starts applying a template to many
// titles in the background; progress shows in the Activity window.
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { z } from "zod"
import { getAssetFolderById } from "@/lib/db"
import { TEMPLATE_ID_REGEX, loadTemplate } from "@/lib/template-loader"
import { NO_TEMPLATE, startBulkApply } from "@/lib/jobs"

const bodySchema = z.object({
  /** A collection name; omitted for a hand-picked selection (the library is named then). */
  scope: z.string().min(1).max(200).optional(),
  titles: z.array(z.string().min(1)).min(1).max(20_000),
  /** "" = no template: the base poster only, as it is. */
  templateId: z.union([z.literal(""), z.string().regex(TEMPLATE_ID_REGEX)]),
  // "original" is the old name of "current" (older open tabs may still send it)
  startFrom: z.enum(["tmdb", "current", "original"]).transform((v) => (v === "original" ? "current" : v)),
  withLogo: z.boolean(),
  /** Show posters, season posters, or both; default the posters only. */
  targets: z.enum(["posters", "seasons", "both"]).optional(),
})

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  const parsed = bodySchema.safeParse(await request.json())
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })

  const { scope, ...rest } = parsed.data
  let templateName = NO_TEMPLATE
  if (rest.templateId) {
    const template = await loadTemplate(rest.templateId).catch(() => null)
    if (!template) return NextResponse.json({ error: "Template not found" }, { status: 404 })
    templateName = template.name
  }
  const job = startBulkApply({ folder, heading: scope ?? folder.label, templateName, ...rest })
  return NextResponse.json(job, { status: 202 })
}
