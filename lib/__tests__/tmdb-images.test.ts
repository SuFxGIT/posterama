// @vitest-environment node
import { describe, it, expect } from "vitest"
import { mapImage, sortByVoteDesc, mapImages, dedupeByFilePath } from "@/lib/tmdb-images"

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

describe("mapImages", () => {
  const base = {
    iso_639_1: "en",
    aspect_ratio: 0.667,
    width: 500,
    height: 750,
    vote_average: 7.5,
  }

  it("maps non-SVG records normally", () => {
    const records = [{ ...base, file_path: "/abc.jpg" }]
    const result = mapImages(records)
    expect(result).toHaveLength(1)
    expect(result[0].filePath).toBe("/abc.jpg")
  })

  it("filters out .svg records", () => {
    const records = [
      { ...base, file_path: "/logo.svg" },
      { ...base, file_path: "/poster.jpg" },
    ]
    const result = mapImages(records)
    expect(result).toHaveLength(1)
    expect(result[0].filePath).toBe("/poster.jpg")
  })

  it("filters out .SVG records (case-insensitive)", () => {
    const records = [{ ...base, file_path: "/logo.SVG" }]
    expect(mapImages(records)).toHaveLength(0)
  })

  it("passes seasonNumber through to mapped images", () => {
    const records = [{ ...base, file_path: "/poster.jpg" }]
    const result = mapImages(records, 2)
    expect(result[0].seasonNumber).toBe(2)
  })

  it("returns empty array for empty input", () => {
    expect(mapImages([])).toEqual([])
  })
})

describe("dedupeByFilePath", () => {
  it("keeps the first occurrence when filePath is duplicated", () => {
    const imgs = [
      { filePath: "/a.jpg", seasonNumber: null },
      { filePath: "/a.jpg", seasonNumber: 1 },  // duplicate — different seasonNumber
      { filePath: "/b.jpg", seasonNumber: null },
    ]
    expect(dedupeByFilePath(imgs)).toEqual([
      { filePath: "/a.jpg", seasonNumber: null },
      { filePath: "/b.jpg", seasonNumber: null },
    ])
  })

  it("returns an empty array unchanged", () => {
    expect(dedupeByFilePath([])).toEqual([])
  })

  it("returns an array with no duplicates unchanged", () => {
    const imgs = [
      { filePath: "/a.jpg" },
      { filePath: "/b.jpg" },
    ]
    expect(dedupeByFilePath(imgs)).toEqual(imgs)
  })
})
