import { describe, it, expect } from "vitest"
import { arrangeCommunityRepos } from "@/lib/community-sort"
import type { CommunityRepo } from "@/lib/community"

function repo(fullName: string, o: Partial<CommunityRepo> = {}): CommunityRepo {
  return {
    fullName, url: `https://github.com/${fullName}`, owner: fullName.split("/")[0]!, avatarUrl: "", description: null,
    stars: 0, pushedAt: "2026-01-01T00:00:00Z", official: false, templates: [], ...o,
  }
}
const t = (name: string) => ({ dir: name, name, description: null, thumbUrl: null })

const official = repo("posterama/posterama-templates", { official: true, stars: 1, templates: [t("Abyss"), t("Float")] })
const popular = repo("bob/neon", { stars: 9, pushedAt: "2026-02-01T00:00:00Z", templates: [t("Neon")] })
const fresh = repo("amy/dark", { stars: 2, pushedAt: "2026-06-01T00:00:00Z", description: "Moody posters",
  templates: [t("A"), t("B"), t("C")] })
const all = [popular, fresh, official]
const names = (rs: CommunityRepo[]) => rs.map((r) => r.fullName)

describe("arrangeCommunityRepos", () => {
  it("featured keeps the official repo first, then stars", () => {
    expect(names(arrangeCommunityRepos(all, {}))).toEqual(["posterama/posterama-templates", "bob/neon", "amy/dark"])
  })
  it("sorts by stars, updates, template count and name", () => {
    expect(names(arrangeCommunityRepos(all, { sort: "stars" }))[0]).toBe("bob/neon")
    expect(names(arrangeCommunityRepos(all, { sort: "updated" }))[0]).toBe("amy/dark")
    expect(names(arrangeCommunityRepos(all, { sort: "templates" }))).toEqual(["amy/dark", "posterama/posterama-templates", "bob/neon"])
    expect(names(arrangeCommunityRepos(all, { sort: "name" }))).toEqual(["amy/dark", "bob/neon", "posterama/posterama-templates"])
  })
  it("searches names, descriptions and template names", () => {
    expect(names(arrangeCommunityRepos(all, { query: "moody" }))).toEqual(["amy/dark"])
    expect(names(arrangeCommunityRepos(all, { query: "FLOAT" }))).toEqual(["posterama/posterama-templates"])
  })
  it("filters by added state", () => {
    const isAdded = (r: CommunityRepo) => r.official
    expect(names(arrangeCommunityRepos(all, { show: "added", isAdded }))).toEqual(["posterama/posterama-templates"])
    expect(names(arrangeCommunityRepos(all, { show: "not-added", isAdded }))).toEqual(["bob/neon", "amy/dark"])
  })
  it("does not reorder the input array", () => {
    const input = [...all]
    arrangeCommunityRepos(input, { sort: "name" })
    expect(names(input)).toEqual(names(all))
  })
})
