// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("@/lib/constants", () => ({
  TEMPLATES_DIR: "/config/templates",
  TEMPLATES_LOCAL_DIR: "/config/templates/local",
  TEMPLATES_REPOS_DIR: "/config/templates/repos",
}))

vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn() },
}))

vi.mock("fs", () => ({
  existsSync: vi.fn(),
  readdirSync: vi.fn(),
}))

vi.mock("fs/promises", () => ({
  readFile: vi.fn(),
}))

vi.mock("js-yaml", () => ({
  load: vi.fn(),
}))

import * as fs from "fs"
import { readFile } from "fs/promises"
import { load as loadYaml } from "js-yaml"
import { TEMPLATE_ID_REGEX, loadTemplate, listTemplates } from "@/lib/template-loader"

beforeEach(() => { vi.clearAllMocks() })

// ---------------------------------------------------------------------------
// TEMPLATE_ID_REGEX
// ---------------------------------------------------------------------------
describe("TEMPLATE_ID_REGEX", () => {
  it("accepts local/<name>", () => {
    expect(TEMPLATE_ID_REGEX.test("local/my-template")).toBe(true)
  })
  it("accepts repos/<owner>/<reponame> (single-template repo)", () => {
    expect(TEMPLATE_ID_REGEX.test("repos/alice/dark-theme")).toBe(true)
  })
  it("accepts repos/<owner>/<reponame>/<template> (multi-template repo)", () => {
    expect(TEMPLATE_ID_REGEX.test("repos/alice/dark-theme/DarkMatte")).toBe(true)
  })
  it("rejects bare name without prefix", () => {
    expect(TEMPLATE_ID_REGEX.test("my-template")).toBe(false)
  })
  it("rejects five-segment repos path", () => {
    expect(TEMPLATE_ID_REGEX.test("repos/a/b/c/d")).toBe(false)
  })
  it("rejects path traversal", () => {
    expect(TEMPLATE_ID_REGEX.test("local/../etc/passwd")).toBe(false)
  })
  it("rejects local with two sub-segments", () => {
    expect(TEMPLATE_ID_REGEX.test("local/a/b")).toBe(false)
  })
  it("rejects repos with only owner segment", () => {
    expect(TEMPLATE_ID_REGEX.test("repos/alice")).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// loadTemplate
// ---------------------------------------------------------------------------
describe("loadTemplate", () => {
  it("throws on invalid ID", async () => {
    await expect(loadTemplate("bad-id")).rejects.toThrow("Invalid template ID")
  })

  it("throws when file read fails", async () => {
    vi.mocked(readFile).mockRejectedValueOnce(new Error("ENOENT: no such file"))
    await expect(loadTemplate("local/my-template")).rejects.toThrow("Template not found: local/my-template")
  })

  it("throws when YAML parse fails", async () => {
    vi.mocked(readFile).mockResolvedValueOnce("---")
    vi.mocked(loadYaml).mockImplementationOnce(() => { throw new Error("bad yaml") })
    await expect(loadTemplate("local/my-template")).rejects.toThrow()
  })

  it("throws when Zod validation fails (missing name)", async () => {
    vi.mocked(readFile).mockResolvedValueOnce("steps: []")
    vi.mocked(loadYaml).mockReturnValueOnce({ steps: [] })
    await expect(loadTemplate("local/my-template")).rejects.toThrow()
  })

  it("returns parsed template with stepCount", async () => {
    vi.mocked(readFile).mockResolvedValueOnce("name: Test\nsteps:\n  - name: s1\n    args: ['-x']")
    vi.mocked(loadYaml).mockReturnValueOnce({
      name: "Test",
      steps: [{ name: "s1", args: ["-x"] }],
    })
    const t = await loadTemplate("local/my-template")
    expect(t.id).toBe("local/my-template")
    expect(t.name).toBe("Test")
    expect(t.stepCount).toBe(1)
  })

  it("returns undefined description when not set", async () => {
    vi.mocked(readFile).mockResolvedValueOnce("")
    vi.mocked(loadYaml).mockReturnValueOnce({ name: "T", steps: [] })
    const t = await loadTemplate("local/t")
    expect(t.description).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// listTemplates
// ---------------------------------------------------------------------------
describe("listTemplates", () => {
  it("returns empty array when dirs don't exist", async () => {
    vi.mocked(fs.existsSync).mockReturnValue(false)
    const result = await listTemplates()
    expect(result).toEqual([])
  })

  it("returns entry for local single-template", async () => {
    // local/ exists, has one subdir with template.yml
    vi.mocked(fs.existsSync).mockImplementation((p) => {
      if (p === "/config/templates/local") return true
      if (p === "/config/templates/repos") return false
      if (String(p).endsWith("template.yml")) return true
      return false
    })
    vi.mocked(fs.readdirSync).mockReturnValueOnce([
      { name: "status-radiant", isDirectory: () => true } as ReturnType<typeof fs.readdirSync>[0],
    ])
    vi.mocked(readFile).mockResolvedValueOnce("")
    vi.mocked(loadYaml).mockReturnValueOnce({ name: "Status Radiant", steps: [] })

    const result = await listTemplates()
    expect(result).toHaveLength(1)
    expect(result[0]?.id).toBe("local/status-radiant")
    expect(result[0]?.name).toBe("Status Radiant")
  })

  it("includes error entry when template load fails", async () => {
    vi.mocked(fs.existsSync).mockImplementation((p) => {
      if (p === "/config/templates/local") return true
      if (p === "/config/templates/repos") return false
      if (String(p).endsWith("template.yml")) return true
      return false
    })
    vi.mocked(fs.readdirSync).mockReturnValueOnce([
      { name: "bad-template", isDirectory: () => true } as ReturnType<typeof fs.readdirSync>[0],
    ])
    vi.mocked(readFile).mockRejectedValueOnce(new Error("ENOENT"))

    const result = await listTemplates()
    expect(result).toHaveLength(1)
    expect(result[0]?.id).toBe("local/bad-template")
    expect(result[0]?.error).toBeDefined()
  })

  it("returns entries for repos multi-template repo", async () => {
    // repos/ exists; has one owner dir (alice) with one repo dir (dark-theme)
    // dark-theme has no root template.yml, but a sub-template DarkMatte/template.yml
    vi.mocked(fs.existsSync).mockImplementation((p) => {
      if (p === "/config/templates/local") return false
      if (p === "/config/templates/repos") return true
      if (String(p) === "/config/templates/repos/alice/dark-theme/template.yml") return false
      if (String(p) === "/config/templates/repos/alice/dark-theme/DarkMatte/template.yml") return true
      return false
    })
    vi.mocked(fs.readdirSync)
      // owner dirs
      .mockReturnValueOnce([{ name: "alice", isDirectory: () => true } as ReturnType<typeof fs.readdirSync>[0]])
      // repo dirs under alice/
      .mockReturnValueOnce([{ name: "dark-theme", isDirectory: () => true } as ReturnType<typeof fs.readdirSync>[0]])
      // template dirs under dark-theme/
      .mockReturnValueOnce([{ name: "DarkMatte", isDirectory: () => true } as ReturnType<typeof fs.readdirSync>[0]])
    vi.mocked(readFile).mockResolvedValueOnce("")
    vi.mocked(loadYaml).mockReturnValueOnce({ name: "Dark Matte", steps: [] })

    const result = await listTemplates()
    expect(result).toHaveLength(1)
    expect(result[0]?.id).toBe("repos/alice/dark-theme/DarkMatte")
    expect(result[0]?.name).toBe("Dark Matte")
  })

  it("returns entry for repos single-template repo", async () => {
    vi.mocked(fs.existsSync).mockImplementation((p) => {
      if (p === "/config/templates/local") return false
      if (p === "/config/templates/repos") return true
      if (String(p) === "/config/templates/repos/alice/solo-theme/template.yml") return true
      return false
    })
    vi.mocked(fs.readdirSync)
      // owner dirs
      .mockReturnValueOnce([{ name: "alice", isDirectory: () => true } as ReturnType<typeof fs.readdirSync>[0]])
      // repo dirs under alice/
      .mockReturnValueOnce([{ name: "solo-theme", isDirectory: () => true } as ReturnType<typeof fs.readdirSync>[0]])
    vi.mocked(readFile).mockResolvedValueOnce("")
    vi.mocked(loadYaml).mockReturnValueOnce({ name: "Solo Theme", steps: [] })

    const result = await listTemplates()
    expect(result).toHaveLength(1)
    expect(result[0]?.id).toBe("repos/alice/solo-theme")
    expect(result[0]?.name).toBe("Solo Theme")
  })
})
