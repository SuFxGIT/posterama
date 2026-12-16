// lib/community.ts — server-only
// Finds template repositories people share on GitHub: forks of the starter and the
// default repo that changed since forking, and any repo with the community topic.

import { load as loadYaml } from "js-yaml"
import { cacheGet, cacheSet } from "@/lib/cache"
import { logger } from "@/lib/logger"
import { communityThumbSrc } from "@/lib/community-thumbs"

export const STARTER_REPO = "SuFxGIT/posterama-templates"
export const OFFICIAL_REPO = "posterama/posterama-templates"
export const COMMUNITY_TOPIC = "posterama-templates"

const LIST_CACHE = "community"
const REPO_CACHE = "community-repos"
// Short enough that a push shows up soon (a repo's templates are re-read only when
// its last-push time changes, so a refresh costs a few GitHub calls)
const LIST_TTL = 10 * 60 * 1000
const REPO_TTL = 30 * 24 * 60 * 60 * 1000 // keyed by last push, so it never goes stale
const MAX_REPOS = 60

export type CommunityTemplate = {
  dir: string
  name: string
  description: string | null
  thumbUrl: string | null
}

export type CommunityRepo = {
  fullName: string
  url: string
  owner: string
  avatarUrl: string
  description: string | null
  stars: number
  pushedAt: string
  official: boolean
  templates: CommunityTemplate[]
}

export type GitHubRepo = {
  full_name: string
  html_url: string
  description: string | null
  stargazers_count: number
  pushed_at: string
  created_at: string
  default_branch: string
  archived: boolean
  owner: { login: string; avatar_url: string }
}

export class GitHubError extends Error {}

async function github<T>(path: string): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "Posterama" }
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  const res = await fetch(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(15000) })
  if (res.ok) return (await res.json()) as T
  if ((res.status === 403 || res.status === 429) && res.headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000
    const minutes = Math.max(1, Math.ceil((reset - Date.now()) / 60000))
    throw new GitHubError(`GitHub's hourly limit is used up. Try again in ${minutes} min.`)
  }
  throw new GitHubError(`GitHub answered ${res.status} for ${path.split("?")[0]}`)
}

const rawUrl = (repo: GitHubRepo, path: string) =>
  `https://raw.githubusercontent.com/${repo.full_name}/${encodeURIComponent(repo.default_branch)}/${path.split("/").map(encodeURIComponent).join("/")}`

/**
 * Repos worth listing: never the starter or an archived repo, and a fork only once
 * its owner pushed to it (a fresh fork's last push predates its creation).
 */
export function pickCommunityRepos(topic: GitHubRepo[], forks: GitHubRepo[]): GitHubRepo[] {
  const byName = new Map<string, GitHubRepo>()
  const changed = (r: GitHubRepo) => Date.parse(r.pushed_at) > Date.parse(r.created_at)
  for (const r of [...topic, ...forks.filter(changed)]) {
    if (r.archived || r.full_name.toLowerCase() === STARTER_REPO.toLowerCase()) continue
    byName.set(r.full_name.toLowerCase(), r)
  }
  const official = (r: GitHubRepo) => r.full_name.toLowerCase() === OFFICIAL_REPO.toLowerCase()
  return [...byName.values()]
    .sort((a, b) =>
      Number(official(b)) - Number(official(a)) ||
      b.stargazers_count - a.stargazers_count ||
      Date.parse(b.pushed_at) - Date.parse(a.pushed_at))
    .slice(0, MAX_REPOS)
}

/** Template folders in a repo's file list: `<dir>/template.yml`, or one at the root. */
export function templateDirs(paths: string[]): { dir: string; hasThumb: boolean }[] {
  const files = new Set(paths)
  return paths
    .map((p) => (p === "template.yml" ? "" : /^([^/]+)\/template\.yml$/.exec(p)?.[1]))
    .filter((d): d is string => d !== undefined)
    .map((dir) => ({ dir, hasThumb: files.has(`${dir ? dir + "/" : ""}resources/metadata/thumb.png`) }))
    .sort((a, b) => a.dir.localeCompare(b.dir))
}

async function repoTemplates(repo: GitHubRepo): Promise<CommunityTemplate[]> {
  const key = `v2:${repo.full_name}@${repo.pushed_at}`
  const cached = cacheGet(REPO_CACHE, key) as CommunityTemplate[] | null
  if (cached) return cached

  const tree = await github<{ tree: { path: string; sha?: string }[] }>(
    `/repos/${repo.full_name}/git/trees/${encodeURIComponent(repo.default_branch)}?recursive=1`,
  )
  const shas = new Map(tree.tree.map((t) => [t.path, t.sha]))
  const templates = await Promise.all(
    templateDirs(tree.tree.map((t) => t.path)).map(async ({ dir, hasThumb }) => {
      const prefix = dir ? dir + "/" : ""
      let meta: { name?: unknown; description?: unknown } = {}
      try {
        const res = await fetch(rawUrl(repo, `${prefix}template.yml`), { signal: AbortSignal.timeout(15000) })
        if (res.ok) meta = (loadYaml(await res.text()) as typeof meta) ?? {}
      } catch {
        // name falls back to the folder name
      }
      return {
        dir,
        name: typeof meta.name === "string" && meta.name ? meta.name : dir || repo.full_name.split("/")[1],
        description: typeof meta.description === "string" ? meta.description : null,
        thumbUrl: hasThumb
          ? communityThumbSrc(rawUrl(repo, `${prefix}resources/metadata/thumb.png`), shas.get(`${prefix}resources/metadata/thumb.png`))
          : null,
      }
    }),
  )
  cacheSet(REPO_CACHE, key, templates, REPO_TTL)
  return templates
}

/** All shared template repos with their templates, cached for ten minutes. */
export async function getCommunityRepos(): Promise<CommunityRepo[]> {
  const cached = cacheGet(LIST_CACHE, "list") as CommunityRepo[] | null
  if (cached) return cached

  const [topic, starterForks, officialForks] = await Promise.all([
    github<{ items: GitHubRepo[] }>(`/search/repositories?q=topic:${COMMUNITY_TOPIC}&per_page=100`),
    github<GitHubRepo[]>(`/repos/${STARTER_REPO}/forks?per_page=100&sort=newest`),
    github<GitHubRepo[]>(`/repos/${OFFICIAL_REPO}/forks?per_page=100&sort=newest`),
  ])

  const repos: CommunityRepo[] = []
  for (const r of pickCommunityRepos(topic.items, [...starterForks, ...officialForks])) {
    let templates: CommunityTemplate[]
    try {
      templates = await repoTemplates(r)
    } catch (err) {
      if (err instanceof GitHubError && err.message.startsWith("GitHub's hourly")) throw err
      logger.warn({ msg: "community_repo_failed", repo: r.full_name, err: err instanceof Error ? err.message : String(err) })
      continue
    }
    if (templates.length === 0) continue
    repos.push({
      fullName: r.full_name,
      url: r.html_url,
      owner: r.owner.login,
      avatarUrl: r.owner.avatar_url,
      description: r.description,
      stars: r.stargazers_count,
      pushedAt: r.pushed_at,
      official: r.full_name.toLowerCase() === OFFICIAL_REPO.toLowerCase(),
      templates,
    })
  }
  cacheSet(LIST_CACHE, "list", repos, LIST_TTL)
  return repos
}
