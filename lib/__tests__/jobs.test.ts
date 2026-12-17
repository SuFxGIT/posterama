// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { mkdtempSync, mkdirSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import type { AssetFolder } from "@/lib/schema"

const renderForTitle = vi.fn()
const savePoster = vi.fn()
const recordActivity = vi.fn()
const markSeasonPoster = vi.fn()
const seasonTargetsFor = vi.fn()

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock("@/lib/bulk-render", () => {
  class BulkSkip extends Error {}
  return {
    BulkSkip,
    renderForTitle: (...a: unknown[]) => renderForTitle(...a),
    seasonTargetsFor: (...a: unknown[]) => seasonTargetsFor(...a),
  }
})
vi.mock("@/lib/poster-files", () => ({ savePoster: (...a: unknown[]) => savePoster(...a) }))
vi.mock("@/lib/season-states", () => ({ markSeasonPoster: (...a: unknown[]) => markSeasonPoster(...a) }))
vi.mock("@/lib/activity", () => ({ recordActivity: (...a: unknown[]) => recordActivity(...a) }))

let root: string

async function waitForJobs(listJobs: () => unknown[]) {
  for (let i = 0; i < 200 && listJobs().length > 0; i++) await new Promise((r) => setTimeout(r, 5))
}

describe("startBulkApply", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    root = mkdtempSync(join(tmpdir(), "posterama-jobs-"))
    for (const t of ["A (2000)", "B (2001)", "C (2002)"]) mkdirSync(join(root, t))
    vi.stubEnv("THUMBS_PATH", join(root, "thumbs"))
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })

  it("renders and saves each title, then records one Activity entry and drops the job", async () => {
    const { BulkSkip } = await import("@/lib/bulk-render")
    const { startBulkApply, listJobs } = await import("@/lib/jobs")
    renderForTitle.mockImplementation(async ({ dirTitle }: { dirTitle: string }) => {
      if (dirTitle === "B (2001)") throw new BulkSkip("No poster on disk")
      if (dirTitle === "C (2002)") throw new Error("boom")
      return { base: "tmdb", logo: true }
    })

    const folder = { id: "f", path: root, label: "Movies" } as AssetFolder
    const job = startBulkApply({
      folder, heading: "Pixar", titles: ["A (2000)", "B (2001)", "C (2002)", "Missing"],
      templateId: "repos/sufxgit/poster-templates/Collection", startFrom: "tmdb", withLogo: true,
    })
    expect(job).toMatchObject({ total: 4, label: "Collection → Pixar" })
    expect(listJobs()).toHaveLength(1)

    await waitForJobs(listJobs)
    expect(listJobs()).toHaveLength(0)
    expect(savePoster).toHaveBeenCalledTimes(1)
    expect(recordActivity).toHaveBeenCalledTimes(1)
    const entry = recordActivity.mock.calls[0]![0] as { summary: string; items: { title: string; result: string }[]; kind: string }
    expect(entry.kind).toBe("templates")
    expect(entry.summary).toBe("Applied Collection to 1 of 4 posters in Pixar, 2 skipped, 1 failed")
    expect(Object.fromEntries(entry.items.map((i) => [i.title, i.result]))).toEqual({
      "A (2000)": "applied", "B (2001)": "skipped", "C (2002)": "failed", Missing: "skipped",
    })
  })

  it("labels the job with the template's display name when given", async () => {
    const { startBulkApply, listJobs } = await import("@/lib/jobs")
    renderForTitle.mockResolvedValue({ base: "tmdb", logo: false })
    const folder = { id: "f", path: root, label: "Movies" } as AssetFolder
    const job = startBulkApply({ folder, heading: "Movies", titles: ["A (2000)"], templateId: "repos/x/y/Top-logo", templateName: "Top logo", startFrom: "tmdb", withLogo: false })
    expect(job.label).toBe("Top logo → Movies")
    await waitForJobs(listJobs)
    expect((recordActivity.mock.calls[0]![0] as { summary: string }).summary).toBe("Applied Top logo to 1 of 1 poster in Movies")
  })

  it("stops after the titles in progress", async () => {
    const { startBulkApply, stopJob, listJobs } = await import("@/lib/jobs")
    renderForTitle.mockImplementation(() => new Promise((r) => setTimeout(() => r({ base: "original", logo: false }), 20)))
    const folder = { id: "f", path: root, label: "Movies" } as AssetFolder
    const titles = ["A (2000)", "B (2001)", "C (2002)"]
    const job = startBulkApply({ folder, heading: "Set", titles, templateId: "local/X", startFrom: "original", withLogo: false })
    expect(stopJob(job.id)).toBe(true)
    await waitForJobs(listJobs)
    expect(renderForTitle.mock.calls.length).toBeLessThan(titles.length)
    const entry = recordActivity.mock.calls[0]![0] as { summary: string }
    expect(entry.summary).toMatch(/stopped after/)
  })

  it("adds a unit per season when seasons are targeted, saving each as its season", async () => {
    const { startBulkApply, listJobs } = await import("@/lib/jobs")
    renderForTitle.mockResolvedValue({ base: "tmdb", logo: true })
    seasonTargetsFor.mockImplementation((_f: string, dirTitle: string) => (dirTitle === "A (2000)" ? [1, 2] : []))
    const folder = { id: "f", path: root, label: "TV" } as AssetFolder
    const job = startBulkApply({
      folder, heading: "TV", titles: ["A (2000)", "B (2001)"], templateId: "local/X",
      startFrom: "tmdb", withLogo: true, targets: "both",
    })
    expect(job.total).toBe(4)
    await waitForJobs(listJobs)
    const seasons = savePoster.mock.calls.map((c) => (c[0] as { seasonNumber?: number }).seasonNumber)
    expect(seasons.sort()).toEqual([1, 2, undefined, undefined])
    expect(markSeasonPoster).toHaveBeenCalledTimes(2)
    const entry = recordActivity.mock.calls[0]![0] as { items: { title: string }[]; trigger: string }
    expect(entry.items.map((i) => i.title).sort()).toEqual(["A (2000)", "A (2000) · Season 1", "A (2000) · Season 2", "B (2001)"])
    expect(entry.trigger).toMatch(/with seasons/)
  })

  it("renders only seasons in seasons mode", async () => {
    const { startBulkApply, listJobs } = await import("@/lib/jobs")
    renderForTitle.mockResolvedValue({ base: "original", logo: false })
    seasonTargetsFor.mockReturnValue([0, 3])
    const folder = { id: "f", path: root, label: "TV" } as AssetFolder
    const job = startBulkApply({ folder, heading: "TV", titles: ["A (2000)"], templateId: "local/X", startFrom: "original", withLogo: false, targets: "seasons" })
    expect(job.total).toBe(2)
    await waitForJobs(listJobs)
    const entry = recordActivity.mock.calls[0]![0] as { items: { title: string }[] }
    expect(entry.items.map((i) => i.title).sort()).toEqual(["A (2000) · Season 3", "A (2000) · Specials"])
  })
})

describe("bulkSummary", () => {
  const job = { applied: 4, skipped: 1, failed: 0, total: 5, stopping: false } as Parameters<typeof import("@/lib/jobs").bulkSummary>[0]
  it("names the template", async () => {
    const { bulkSummary } = await import("@/lib/jobs")
    expect(bulkSummary(job, "Glow", "Movies")).toBe("Applied Glow to 4 of 5 posters in Movies, 1 skipped")
  })
  it("says no template when there was none", async () => {
    const { bulkSummary, NO_TEMPLATE } = await import("@/lib/jobs")
    expect(bulkSummary(job, NO_TEMPLATE, "Movies 4K")).toBe("Saved 4 of 5 posters in Movies 4K with no template, 1 skipped")
  })
})
