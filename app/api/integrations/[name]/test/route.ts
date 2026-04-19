export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { z } from "zod"
import { logger } from "@/lib/logger"

const bodySchema = z.object({ key: z.string().min(1) })

type TestResult = { ok: boolean; message?: string }

async function testTmdb(key: string): Promise<TestResult> {
  try {
    const res = await fetch(
      `https://api.themoviedb.org/3/configuration?api_key=${encodeURIComponent(key)}`,
      { signal: AbortSignal.timeout(8000) }
    )
    if (res.ok) return { ok: true }
    const data = (await res.json()) as { status_message?: string }
    return { ok: false, message: data.status_message ?? `HTTP ${res.status}` }
  } catch {
    return { ok: false, message: "Could not reach TMDB — check your network." }
  }
}

async function testFanart(key: string): Promise<TestResult> {
  try {
    // Use The Matrix (TMDB id 603) as a known-good title to probe the API
    const res = await fetch(
      `https://webservice.fanart.tv/v3/movies/603?api_key=${encodeURIComponent(key)}`,
      { signal: AbortSignal.timeout(8000) }
    )
    if (res.ok) return { ok: true }
    const data = (await res.json()) as { error_message?: string }
    return { ok: false, message: data.error_message ?? `HTTP ${res.status}` }
  } catch {
    return { ok: false, message: "Could not reach Fanart.tv — check your network." }
  }
}

const TESTERS: Record<string, (key: string) => Promise<TestResult>> = {
  tmdb: testTmdb,
  fanart: testFanart,
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ name: string }> }
) {
  const { name } = await params
  const tester = TESTERS[name]
  if (!tester) {
    return NextResponse.json({ error: "Unknown integration" }, { status: 404 })
  }

  try {
    const body: unknown = await request.json()
    const parsed = bodySchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: "key is required" }, { status: 400 })
    }
    const result = await tester(parsed.data.key)
    logger.info({ msg: "integration_test", name, ok: result.ok })
    return NextResponse.json(result)
  } catch (err) {
    logger.error({ msg: "integration_test_failed", name, err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to test integration" }, { status: 500 })
  }
}
