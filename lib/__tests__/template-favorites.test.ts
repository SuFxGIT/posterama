// @vitest-environment node
import { describe, it, expect, afterEach, vi } from "vitest"

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

async function load() {
  vi.resetModules()
  vi.stubEnv("DB_PATH", ":memory:")
  return import("@/lib/template-favorites")
}

describe("template favourites", () => {
  afterEach(() => vi.unstubAllEnvs())

  it("stars and unstars templates, and repeating a call changes nothing", async () => {
    const f = await load()
    expect(f.favoriteTemplateIds()).toEqual(new Set())
    f.setTemplateFavorite("repos/sufxgit/darkmatte-variations/DarkMatte-Text-B", true)
    f.setTemplateFavorite("repos/sufxgit/darkmatte-variations/DarkMatte-Text-B", true)
    f.setTemplateFavorite("local/Scene-Pill", true)
    expect(f.favoriteTemplateIds()).toEqual(new Set(["repos/sufxgit/darkmatte-variations/DarkMatte-Text-B", "local/Scene-Pill"]))
    f.setTemplateFavorite("local/Scene-Pill", false)
    f.setTemplateFavorite("local/Scene-Pill", false)
    expect(f.favoriteTemplateIds()).toEqual(new Set(["repos/sufxgit/darkmatte-variations/DarkMatte-Text-B"]))
  })
})
