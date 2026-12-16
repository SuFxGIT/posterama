import { describe, it, expect } from "vitest"
import { mkdtempSync, writeFileSync, statSync, utimesSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { thumbIsFresh, stampThumb, thumbCacheControl } from "@/lib/thumbnails"

function files() {
  const dir = mkdtempSync(join(tmpdir(), "thumbs-"))
  const src = join(dir, "poster.jpg")
  const cache = join(dir, "thumb.webp")
  writeFileSync(src, "a")
  writeFileSync(cache, "b")
  return { src, cache }
}

describe("thumbnail freshness", () => {
  it("is fresh once stamped with the source's mtime", () => {
    const { src, cache } = files()
    utimesSync(src, new Date(), new Date("2026-12-15T13:48:36.366Z"))
    stampThumb(cache, statSync(src))
    expect(thumbIsFresh(cache, statSync(src))).toBe(true)
  })
  it("is stale when the source is OLDER than the cache (asset folder switched to a copy)", () => {
    const { src, cache } = files()
    utimesSync(src, new Date(), new Date("2026-12-16T00:00:00Z"))
    stampThumb(cache, statSync(src))
    utimesSync(src, new Date(), new Date("2026-12-15T00:00:00Z"))
    expect(thumbIsFresh(cache, statSync(src))).toBe(false)
  })
  it("is stale when the source is newer", () => {
    const { src, cache } = files()
    stampThumb(cache, statSync(src))
    utimesSync(src, new Date(), new Date(Date.now() + 60_000))
    expect(thumbIsFresh(cache, statSync(src))).toBe(false)
  })
  it("is stale when there is no cached thumbnail", () => {
    const { src } = files()
    expect(thumbIsFresh(join(tmpdir(), "missing-thumb.webp"), statSync(src))).toBe(false)
  })
  it("lets the browser keep only versioned URLs", () => {
    expect(thumbCacheControl(new Request("http://x/api/asset-folders/f/thumb/T?v=1"))).toContain("immutable")
    expect(thumbCacheControl(new Request("http://x/api/asset-folders/f/thumb/T"))).toBe("no-cache")
  })
})
