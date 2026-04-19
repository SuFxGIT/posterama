// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("@/lib/constants", () => ({
  TEMPLATES_REPOS_DIR: "/config/templates/repos",
}))

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn() },
}))

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(),
    insert: vi.fn(),
    delete: vi.fn(),
    update: vi.fn(),
  },
}))

vi.mock("@/lib/schema", () => ({
  templateRepos: {},
}))

vi.mock("fs", () => ({
  existsSync: vi.fn(),
  rmSync: vi.fn(),
}))

vi.mock("simple-git", () => ({
  default: vi.fn(),
}))

import { deriveDirName, deriveUniqueDirName } from "@/lib/template-repos"

// ---------------------------------------------------------------------------
// deriveDirName
// ---------------------------------------------------------------------------
describe("deriveDirName", () => {
  it("returns owner/repo from a standard HTTPS URL", () => {
    expect(deriveDirName("https://github.com/Alice/dark-theme")).toBe("alice/dark-theme")
  })
  it("strips .git suffix from the repo segment", () => {
    expect(deriveDirName("https://github.com/Alice/dark-theme.git")).toBe("alice/dark-theme")
  })
  it("strips trailing slashes", () => {
    expect(deriveDirName("https://github.com/Alice/dark-theme/")).toBe("alice/dark-theme")
  })
  it("lowercases both segments", () => {
    expect(deriveDirName("https://github.com/MyOrg/MyTemplates")).toBe("myorg/mytemplates")
  })
  it("normalises SSH colon-style URLs", () => {
    expect(deriveDirName("git@github.com:Alsharad/poster-templates.git")).toBe("alsharad/poster-templates")
  })
  it("returns empty string when URL has only one path segment after host", () => {
    expect(deriveDirName("https://github.com/only-repo")).toBe("")
  })
  it("returns empty string for a bare host URL", () => {
    expect(deriveDirName("https://github.com/")).toBe("")
  })
  it("strips query strings before processing", () => {
    expect(deriveDirName("https://github.com/Alice/dark-theme?tab=readme")).toBe("alice/dark-theme")
  })
  it("strips fragments before processing", () => {
    expect(deriveDirName("https://github.com/Alice/dark-theme#readme")).toBe("alice/dark-theme")
  })
  it("ignores extra path segments beyond owner/repo", () => {
    expect(deriveDirName("https://github.com/Alice/dark-theme/tree/main")).toBe("alice/dark-theme")
  })
})

// ---------------------------------------------------------------------------
// deriveUniqueDirName
// ---------------------------------------------------------------------------
describe("deriveUniqueDirName", () => {
  it("returns base name when no collision", () => {
    expect(deriveUniqueDirName("https://github.com/alice/repo", [])).toBe("alice/repo")
  })
  it("appends -2 on first collision (suffix on repo segment, not owner)", () => {
    expect(deriveUniqueDirName("https://github.com/alice/repo", ["alice/repo"])).toBe("alice/repo-2")
  })
  it("increments until unique", () => {
    expect(
      deriveUniqueDirName("https://github.com/alice/repo", ["alice/repo", "alice/repo-2", "alice/repo-3"])
    ).toBe("alice/repo-4")
  })
  it("does not treat same repo name under a different owner as a collision", () => {
    expect(deriveUniqueDirName("https://github.com/alice/repo", ["bob/repo"])).toBe("alice/repo")
  })
})
