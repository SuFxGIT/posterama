// @vitest-environment node
import { vi, describe, it, expect, afterEach } from "vitest"

vi.mock("@/lib/cache", () => ({ cacheGet: () => null, cacheSet: () => {} }))
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

import { getCommunityRepos, pickCommunityRepos, templateDirs, GitHubError, type GitHubRepo } from "@/lib/community"

function repo(full_name: string, o: Partial<GitHubRepo> = {}): GitHubRepo {
  return {
    full_name,
    html_url: `https://github.com/${full_name}`,
    description: null,
    stargazers_count: 0,
    created_at: "2026-01-01T00:00:00Z",
    pushed_at: "2026-02-01T00:00:00Z",
    default_branch: "main",
    archived: false,
    owner: { login: full_name.split("/")[0], avatar_url: "" },
    ...o,
  }
}

describe("pickCommunityRepos", () => {
  it("skips the starter, archived repos and forks nobody pushed to", () => {
    const picked = pickCommunityRepos(
      [repo("SuFxGIT/posterama-templates"), repo("a/tagged")],
      [
        repo("b/untouched-fork", { created_at: "2026-03-01T00:00:00Z", pushed_at: "2026-02-01T00:00:00Z" }),
        repo("c/changed-fork"),
        repo("d/archived", { archived: true }),
      ],
    )
    expect(picked.map((r) => r.full_name)).toEqual(["a/tagged", "c/changed-fork"])
  })

  it("lists the official repo first, then by stars, and each repo once", () => {
    const picked = pickCommunityRepos(
      [repo("x/few", { stargazers_count: 1 }), repo("y/many", { stargazers_count: 9 })],
      [repo("posterama/posterama-templates"), repo("Y/many", { stargazers_count: 9 })],
    )
    expect(picked.map((r) => r.full_name)).toEqual(["posterama/posterama-templates", "Y/many", "x/few"])
  })
})

describe("templateDirs", () => {
  it("finds template folders and their thumbnails", () => {
    expect(templateDirs([
      "README.md",
      "Fade/template.yml",
      "Fade/resources/metadata/thumb.png",
      "Card/template.yml",
      "docs/example.jpg",
      "Deep/nested/template.yml",
    ])).toEqual([
      { dir: "Card", hasThumb: false },
      { dir: "Fade", hasThumb: true },
    ])
  })

  it("supports a single template at the repo root", () => {
    expect(templateDirs(["template.yml", "resources/metadata/thumb.png"])).toEqual([{ dir: "", hasThumb: true }])
  })
})

describe("getCommunityRepos", () => {
  afterEach(() => vi.unstubAllGlobals())

  const json = (body: unknown) => ({ ok: true, json: async () => body, text: async () => "" })

  it("returns repos with their templates, named from template.yml", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/search/repositories")) return json({ items: [repo("a/tagged")] })
      if (url.includes("/forks")) return json([])
      if (url.includes("/git/trees/")) return json({ tree: [{ path: "Fade/template.yml" }, { path: "Fade/resources/metadata/thumb.png", sha: "abc123" }] })
      if (url.startsWith("https://raw.githubusercontent.com/a/tagged/main/Fade/template.yml"))
        return { ok: true, text: async () => 'name: "Soft Fade"\ndescription: "A fade"\nsteps: []' }
      throw new Error(`unexpected ${url}`)
    }))
    const [r] = await getCommunityRepos()
    expect(r.fullName).toBe("a/tagged")
    expect(r.templates).toEqual([{
      dir: "Fade",
      name: "Soft Fade",
      description: "A fade",
      thumbUrl: "/api/community/thumb?u=" +
        encodeURIComponent("https://raw.githubusercontent.com/a/tagged/main/Fade/resources/metadata/thumb.png") + "&v=abc123",
    }])
  })

  it("reports GitHub's rate limit with the wait time", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: false,
      status: 403,
      headers: new Headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 600) }),
    })))
    await expect(getCommunityRepos()).rejects.toThrow(GitHubError)
    await expect(getCommunityRepos()).rejects.toThrow(/Try again in 10 min/)
  })
})
