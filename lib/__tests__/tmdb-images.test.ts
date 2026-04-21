// @vitest-environment node
import { describe, it, expect } from "vitest"
import { mapImage, sortByVoteDesc } from "@/lib/tmdb-images"

describe("mapImage", () => {
  it("maps all fields with seasonNumber null by default", () => {
    const raw = {
      file_path: "/abc.jpg",
      iso_639_1: "en",
      aspect_ratio: 0.667,
      width: 500,
      height: 750,
      vote_average: 5.4,
      file_type: ".jpg",
    }
    expect(mapImage(raw)).toEqual({
      filePath: "/abc.jpg",
      isoLang: "en",
      aspectRatio: 0.667,
      width: 500,
      height: 750,
      voteAverage: 5.4,
      fileType: ".jpg",
      seasonNumber: null,
    })
  })

  it("accepts explicit seasonNumber", () => {
    const raw = { file_path: "/s.jpg", iso_639_1: null, aspect_ratio: 0.667, width: 500, height: 750, vote_average: 3.0 }
    expect(mapImage(raw, 2).seasonNumber).toBe(2)
  })

  it("maps null iso_639_1 to null isoLang", () => {
    const raw = { file_path: "/a.jpg", iso_639_1: null, aspect_ratio: 1, width: 100, height: 100, vote_average: 0 }
    expect(mapImage(raw).isoLang).toBeNull()
  })

  it("leaves fileType undefined when absent from raw", () => {
    const raw = { file_path: "/a.jpg", iso_639_1: null, aspect_ratio: 1, width: 100, height: 100, vote_average: 0 }
    expect(mapImage(raw).fileType).toBeUndefined()
  })
})

describe("sortByVoteDesc", () => {
  it("sorts descending by voteAverage", () => {
    const imgs = [
      { voteAverage: 3.0, filePath: "c" },
      { voteAverage: 7.5, filePath: "a" },
      { voteAverage: 5.0, filePath: "b" },
    ]
    const sorted = sortByVoteDesc(imgs)
    expect(sorted.map((i) => i.filePath)).toEqual(["a", "b", "c"])
  })

  it("does not mutate the original array", () => {
    const imgs = [{ voteAverage: 1, filePath: "x" }, { voteAverage: 2, filePath: "y" }]
    const original = [...imgs]
    sortByVoteDesc(imgs)
    expect(imgs).toEqual(original)
  })

  it("returns empty array unchanged", () => {
    expect(sortByVoteDesc([])).toEqual([])
  })
})
