import { describe, it, expect } from "vitest"
import { pickSeasonNumbers, seasonItemLabel } from "@/lib/season-targets"

const seasons = JSON.stringify([
  { season_number: 0, air_date: "2010-01-01" },
  { season_number: 1, air_date: "2011-04-17" },
  { season_number: 2, air_date: "2012-04-01" },
  { season_number: 3, air_date: "2027-01-01" },
  { season_number: 4, air_date: null },
])

describe("pickSeasonNumbers", () => {
  it("takes aired TMDB seasons, skipping Specials, future and undated ones", () => {
    expect(pickSeasonNumbers(seasons, [], "2026-12-16")).toEqual([1, 2])
  })
  it("adds every season that already has a file, Specials included", () => {
    expect(pickSeasonNumbers(seasons, [0, 5, 2], "2026-12-16")).toEqual([0, 1, 2, 5])
  })
  it("falls back to the files on disk without TMDB data", () => {
    expect(pickSeasonNumbers(null, [2, 1], "2026-12-16")).toEqual([1, 2])
    expect(pickSeasonNumbers("not json", [3], "2026-12-16")).toEqual([3])
  })
})

describe("seasonItemLabel", () => {
  it("names the season, with Specials for 0", () => {
    expect(seasonItemLabel("Lost (2004)", 2)).toBe("Lost (2004) · Season 2")
    expect(seasonItemLabel("Lost (2004)", 0)).toBe("Lost (2004) · Specials")
  })
})
