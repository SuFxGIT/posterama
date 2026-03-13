export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { z } from "zod"

const bodySchema = z.object({
  url: z.string().min(1),
  token: z.string().min(1),
})

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json()
    const parsed = bodySchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: "url and token are required" }, { status: 400 })
    }

    const { url: rawUrl, token } = parsed.data
    const url = rawUrl.replace(/\/+$/, "")

    const res = await fetch(`${url}/identity`, {
      headers: {
        "X-Plex-Token": token,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(8000),
    })

    if (res.ok) return NextResponse.json({ ok: true })

    return NextResponse.json(
      { ok: false, message: `HTTP ${res.status}` },
      { status: 200 }
    )
  } catch {
    return NextResponse.json(
      { ok: false, message: "Could not reach server" },
      { status: 200 }
    )
  }
}
