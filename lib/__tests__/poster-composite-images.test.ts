// @vitest-environment node
import { describe, it, expect, vi, afterAll } from "vitest"
import { mkdtempSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import sharp from "sharp"

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

import { writeImageForImageMagick, MAX_IMAGE_SIDE } from "@/lib/poster-composite"

const dir = mkdtempSync(join(tmpdir(), "pc-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0.5 } } }).png().toBuffer()

describe("writeImageForImageMagick", () => {
  it("scales a 32k-pixel-wide logo down and keeps its transparency", async () => {
    const dest = join(dir, "logo.png")
    await writeImageForImageMagick(await png(32000, 4000), dest)
    const meta = await sharp(dest).metadata()
    expect(meta.width).toBe(MAX_IMAGE_SIDE)
    expect(meta.height).toBe(1000)
    expect(meta.hasAlpha).toBe(true)
  })

  it("writes ordinary images unchanged", async () => {
    const buf = await png(1000, 1500)
    const dest = join(dir, "base.png")
    await writeImageForImageMagick(buf, dest)
    expect((await sharp(dest).metadata()).width).toBe(1000)
  })
})
