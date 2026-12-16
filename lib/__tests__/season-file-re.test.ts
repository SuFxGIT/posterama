import { describe, it, expect } from "vitest"
import { seasonFileRe } from "@/lib/thumbnails"

describe("seasonFileRe", () => {
  it("matches a season's own files, padded or not", () => {
    expect(seasonFileRe(0).test("Season00.png")).toBe(true)
    expect(seasonFileRe(0).test("Season0.jpg")).toBe(true)
    expect(seasonFileRe(1).test("Season01.png")).toBe(true)
    expect(seasonFileRe(1).test("season1.webp")).toBe(true)
    expect(seasonFileRe(10).test("Season10.png")).toBe(true)
  })
  it("never matches another season's file", () => {
    expect(seasonFileRe(0).test("Season01.png")).toBe(false)
    expect(seasonFileRe(1).test("Season10.png")).toBe(false)
    expect(seasonFileRe(1).test("Season11.jpg")).toBe(false)
    expect(seasonFileRe(2).test("Season2x.png")).toBe(false)
  })
})
