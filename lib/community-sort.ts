import type { CommunityRepo } from "@/lib/community"

export const COMMUNITY_SORTS = {
  featured: "Featured",
  stars: "Most stars",
  updated: "Recently updated",
  templates: "Most templates",
  name: "Name (A–Z)",
} as const
export type CommunitySort = keyof typeof COMMUNITY_SORTS

export const COMMUNITY_SHOWS = {
  all: "All repos",
  "not-added": "Not added",
  added: "Added",
} as const
export type CommunityShow = keyof typeof COMMUNITY_SHOWS

const byName = (a: CommunityRepo, b: CommunityRepo) =>
  a.fullName.localeCompare(b.fullName, undefined, { sensitivity: "base" })
const byStars = (a: CommunityRepo, b: CommunityRepo) => b.stars - a.stars
const byUpdated = (a: CommunityRepo, b: CommunityRepo) => Date.parse(b.pushedAt) - Date.parse(a.pushedAt)

/**
 * Search, filter and sort the Community list. "Featured" keeps the official
 * repo first, then stars, then recent pushes; the other sorts treat every repo
 * the same. Ties fall back to the name so the order never jumps around.
 */
export function arrangeCommunityRepos(
  repos: CommunityRepo[],
  opts: { query?: string; sort?: CommunitySort; show?: CommunityShow; isAdded?: (r: CommunityRepo) => boolean },
): CommunityRepo[] {
  const q = (opts.query ?? "").trim().toLowerCase()
  const isAdded = opts.isAdded ?? (() => false)
  const show = opts.show ?? "all"
  const out = repos.filter((r) => {
    if (show === "added" && !isAdded(r)) return false
    if (show === "not-added" && isAdded(r)) return false
    if (!q) return true
    return [r.fullName, r.description ?? "", ...r.templates.map((t) => t.name)].some((s) => s.toLowerCase().includes(q))
  })
  const cmp: Record<CommunitySort, (a: CommunityRepo, b: CommunityRepo) => number> = {
    featured: (a, b) => Number(b.official) - Number(a.official) || byStars(a, b) || byUpdated(a, b) || byName(a, b),
    stars: (a, b) => byStars(a, b) || byUpdated(a, b) || byName(a, b),
    updated: (a, b) => byUpdated(a, b) || byName(a, b),
    templates: (a, b) => b.templates.length - a.templates.length || byName(a, b),
    name: byName,
  }
  return out.sort(cmp[opts.sort ?? "featured"])
}
