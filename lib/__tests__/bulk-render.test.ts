// @vitest-environment node
import { describe, it, expect, vi } from "vitest"
import type { TmdbImage } from "@/lib/tmdb-images"

vi.mock("@/lib/db", () => ({ db: {}, getSettings: vi.fn() }))
vi.mock("@/lib/poster-composite", () => ({ posterComposite: vi.fn() }))
vi.mock("@/lib/tmdb", () => ({ findBestCollectionMatch: vi.fn() }))

import { logoMemberCandidates, pickImages } from "@/lib/bulk-render"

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

describe("logoMemberCandidates", () => {
  const m = (title: string, year: number | null) => ({ title, year })
  it("ignores a trailing label in brackets", () => {
    const d = [m("101 Dalmatians", 1996), m("102 Dalmatians", 2000)]
    expect(logoMemberCandidates("101 Dalmatians (Live-Action)", d).map((x) => x.title)).toEqual(["101 Dalmatians"])
    const apes = [m("Rise of the Planet of the Apes", 2011), m("Planet of the Apes", 1968), m("Beneath the Planet of the Apes", 1970)]
    expect(logoMemberCandidates("Planet of the Apes (Original)", apes)[0].title).toBe("Planet of the Apes")
  })
  it("falls back to the oldest member for a TMDB franchise only", () => {
    const bond = [m("Skyfall", 2012), m("Casino Royale", 2006), m("Dr. No", 1962)]
    expect(logoMemberCandidates("James Bond", bond, { franchise: true }).map((x) => x.title))
      .toEqual(["Dr. No", "Casino Royale", "Skyfall"])
    expect(logoMemberCandidates("James Bond", bond)).toEqual([])
    expect(logoMemberCandidates("A24", [m("Midsommar", 2019)], { franchise: false })).toEqual([])
  })
  it("prefers a name match over the franchise fallback", () => {
    expect(logoMemberCandidates("Alien", [m("Prometheus", 2012), m("Alien", 1979)], { franchise: true })[0].title).toBe("Alien")
  })

  it("prefers the member named like the collection, then members starting with it, oldest first", () => {
    const members = [m("Aliens", 1986), m("Alien: Covenant", 2017), m("Alien", 1979), m("Alien³", 1992)]
    expect(logoMemberCandidates("Alien Collection", members).map((x) => x.title))
      .toEqual(["Alien", "Alien³", "Alien: Covenant"])   // "Alien³" reads as "alien"
    const hp = [m("Harry Potter and the Chamber of Secrets", 2002), m("Harry Potter and the Philosopher's Stone", 2001)]
    expect(logoMemberCandidates("Harry Potter", hp)[0].title).toBe("Harry Potter and the Philosopher's Stone")
  })
  it("finds nothing for studio and list collections", () => {
    expect(logoMemberCandidates("A24", [m("Midsommar", 2019), m("Hereditary", 2018)])).toEqual([])
    expect(logoMemberCandidates("Top IMDB Movies", [m("The Godfather", 1972)])).toEqual([])
  })
})
