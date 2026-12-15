// @vitest-environment node
import { describe, it, expect, vi } from "vitest"
import type { TmdbImage } from "@/lib/tmdb-images"

vi.mock("@/lib/db", () => ({ db: {}, getSettings: vi.fn() }))
vi.mock("@/lib/poster-composite", () => ({ posterComposite: vi.fn() }))
vi.mock("@/lib/tmdb", () => ({ findBestCollectionMatch: vi.fn() }))

import { pickImages } from "@/lib/bulk-render"

const img = (filePath: string, isoLang: string | null): TmdbImage => ({
  filePath, isoLang, aspectRatio: 0.667, width: 1000, height: 1500, voteAverage: 5, seasonNumber: null,
})

describe("pickImages", () => {
  it("takes the first textless poster and the first English logo (lists come sorted by votes)", () => {
    const picked = pickImages({
      posters: [img("/en.jpg", "en"), img("/textless.jpg", null), img("/textless2.jpg", null)],
      backdrops: [],
      logos: [img("/null-logo.png", null), img("/en-logo.png", "en")],
    })
    expect(picked).toEqual({ poster: "/textless.jpg", logo: "/en-logo.png" })
  })

  it("falls back to a language-less logo and reports a missing textless poster", () => {
    const picked = pickImages({
      posters: [img("/en.jpg", "en")],
      backdrops: [],
      logos: [img("/fr.png", "fr"), img("/null-logo.png", null)],
    })
    expect(picked).toEqual({ poster: null, logo: "/null-logo.png" })
  })
})
