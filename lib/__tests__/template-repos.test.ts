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
  it("extracts last path segment and strips .git suffix", () => {
    expect(deriveDirName("https://github.com/user/my-templates.git")).toBe("my-templates")
  })
  it("lowercases the result", () => {
    expect(deriveDirName("https://github.com/user/MyTemplates")).toBe("mytemplates")
  })
  it("replaces spaces with hyphens", () => {
    expect(deriveDirName("https://github.com/user/my templates")).toBe("my-templates")
  })
  it("strips trailing slashes before extracting segment", () => {
    expect(deriveDirName("https://github.com/user/repo/")).toBe("repo")
  })
  it("handles no .git suffix", () => {
    expect(deriveDirName("https://github.com/user/dark-theme")).toBe("dark-theme")
  })
  it("returns empty string for malformed URL with no path segment", () => {
    expect(deriveDirName("https://")).toBe("")
  })
})

// ---------------------------------------------------------------------------
// deriveUniqueDirName
// ---------------------------------------------------------------------------
describe("deriveUniqueDirName", () => {
  it("returns base name when no collision", () => {
    expect(deriveUniqueDirName("https://github.com/u/repo", [])).toBe("repo")
  })
  it("appends -2 on first collision", () => {
    expect(deriveUniqueDirName("https://github.com/u/repo", ["repo"])).toBe("repo-2")
  })
  it("increments until unique", () => {
    expect(deriveUniqueDirName("https://github.com/u/repo", ["repo", "repo-2", "repo-3"])).toBe("repo-4")
  })
})
