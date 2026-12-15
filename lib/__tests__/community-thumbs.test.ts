// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { readdirSync, rmSync } from "fs"
import { join } from "path"
import sharp from "sharp"

vi.mock("@/lib/constants", async () => {
  const { mkdtempSync } = await import("fs")
  const { tmpdir } = await import("os")
  const { join } = await import("path")
  return { THUMBS_DIR: mkdtempSync(join(tmpdir(), "community-thumbs-")) }
})

import { communityThumbSrc, getCommunityThumb, isCommunityThumbUrl } from "@/lib/community-thumbs"
import { THUMBS_DIR as dir } from "@/lib/constants"

const RAW = "https://raw.githubusercontent.com/a/b/main/Fade/resources/metadata/thumb.png"

describe("isCommunityThumbUrl", () => {
  it("accepts only template thumbnails on raw.githubusercontent.com", () => {
    expect(isCommunityThumbUrl(RAW)).toBe(true)
    expect(isCommunityThumbUrl("http://raw.githubusercontent.com/a/b/main/X/resources/metadata/thumb.png")).toBe(false)
    expect(isCommunityThumbUrl("https://example.com/a/b/main/X/resources/metadata/thumb.png")).toBe(false)
    expect(isCommunityThumbUrl("https://raw.githubusercontent.com/a/b/main/secret.png")).toBe(false)
    expect(isCommunityThumbUrl(RAW + "?x=1")).toBe(false)
    expect(isCommunityThumbUrl("not a url")).toBe(false)
  })
})

describe("communityThumbSrc", () => {
  it("builds a versioned proxy URL", () => {
    expect(communityThumbSrc(RAW, "s1")).toBe(`/api/community/thumb?u=${encodeURIComponent(RAW)}&v=s1`)
    expect(communityThumbSrc(RAW, undefined)).toBe(`/api/community/thumb?u=${encodeURIComponent(RAW)}`)
  })
})

describe("getCommunityThumb", () => {
  let png: Buffer
  beforeEach(async () => {
    png = await sharp({ create: { width: 1000, height: 1500, channels: 3, background: "#123456" } }).png().toBuffer()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    rmSync(join(dir, "community"), { recursive: true, force: true })
  })

  it("shrinks to a 400px WebP and serves later calls from disk", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, headers: new Headers(), arrayBuffer: async () => png }))
    vi.stubGlobal("fetch", fetchMock)
    const out = await getCommunityThumb(RAW, "s1")
    const meta = await sharp(out).metadata()
    expect(meta.format).toBe("webp")
    expect(meta.width).toBe(400)
    expect(meta.height).toBe(600)
    await getCommunityThumb(RAW, "s1")
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(readdirSync(join(dir, "community"))).toHaveLength(1)
  })

  it("refuses other URLs without fetching", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    await expect(getCommunityThumb("https://example.com/x/resources/metadata/thumb.png", "")).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("refuses oversized files", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, headers: new Headers({ "content-length": String(50 * 1024 * 1024) }), arrayBuffer: async () => png })))
    await expect(getCommunityThumb(RAW, "big")).rejects.toThrow(/too large/)
  })
})
