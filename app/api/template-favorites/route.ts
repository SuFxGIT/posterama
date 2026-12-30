// app/api/template-favorites/route.ts — star or unstar a template.
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { z } from "zod"
import { TEMPLATE_ID_REGEX } from "@/lib/template-loader"
import { setTemplateFavorite } from "@/lib/template-favorites"

const bodySchema = z.object({
  templateId: z.string().regex(TEMPLATE_ID_REGEX),
  favorite: z.boolean(),
})

export async function POST(request: Request) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
  setTemplateFavorite(parsed.data.templateId, parsed.data.favorite)
  return NextResponse.json({ ok: true })
}
