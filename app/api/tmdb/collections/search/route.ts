export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { searchCollections, TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const q = searchParams.get("q")

    if (!q) {
      return NextResponse.json({ error: "q is required" }, { status: 400 })
    }

    const settings = getSettings()
    const apiKey = settings?.tmdbApiKey ?? ""

    const results = await searchCollections(q, apiKey)

    return NextResponse.json(results)
  } catch (err) {
    if (err instanceof TmdbConfigError) {
      return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
    }
    if (err instanceof TmdbUpstreamError) {
      return NextResponse.json({ error: "TMDB request failed" }, { status: 502 })
    }
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
