import { mkdtempSync, writeFileSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { afterAll, describe, expect, it } from "vitest"
import { findCollectionLogo } from "@/lib/collection-logos"

const dir = mkdtempSync(join(tmpdir(), "clogos-"))
for (const f of ["A24.png", "Top IMDB Movies.webp", "28... Later.png", "notes.txt", "Pixar.jpg"]) writeFileSync(join(dir, f), "")
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe("findCollectionLogo", () => {
  it("finds a png or webp named after the collection, ignoring case", () => {
    expect(findCollectionLogo("A24", dir)).toBe(join(dir, "A24.png"))
    expect(findCollectionLogo("top imdb movies", dir)).toBe(join(dir, "Top IMDB Movies.webp"))
    expect(findCollectionLogo("28... Later", dir)).toBe(join(dir, "28... Later.png"))
  })
  it("ignores other files and missing names", () => {
    expect(findCollectionLogo("notes", dir)).toBeNull()
    expect(findCollectionLogo("Pixar", dir)).toBeNull()
    expect(findCollectionLogo("../A24", dir)).toBeNull()
    expect(findCollectionLogo("Dune", dir)).toBeNull()
  })
  it("returns null when the folder doesn't exist", () => {
    expect(findCollectionLogo("A24", join(dir, "missing"))).toBeNull()
  })
})
