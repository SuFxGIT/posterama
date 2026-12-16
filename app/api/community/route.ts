export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { cacheFlush } from "@/lib/cache"
import { getCommunityRepos, GitHubError } from "@/lib/community"
import { logger } from "@/lib/logger"

// GET /api/community — shared template repos on GitHub. ?refresh=1 drops the hour-long list
// cache and each repo's template cache: GitHub's pushed_at (that cache's key) can lag a push.
export async function GET(request: Request) {
  try {
    if (new URL(request.url).searchParams.get("refresh") === "1") {
      cacheFlush("community")
      cacheFlush("community-repos")
    }
    return NextResponse.json({ repos: await getCommunityRepos() })
  } catch (err) {
    const message = err instanceof GitHubError ? err.message : "Could not reach GitHub"
    logger.warn({ msg: "community_list_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
