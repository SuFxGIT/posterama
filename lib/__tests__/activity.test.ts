// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))

async function load() {
  vi.resetModules()
  vi.stubEnv("DB_PATH", ":memory:")
  return import("@/lib/activity")
}

describe("activity log", () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date("2026-12-15T10:00:00Z"), toFake: ["Date"] }))
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it("returns entries newest first with their items, and the newest id", async () => {
    const a = await load()
    expect(a.latestActivityId()).toBe(0)
    a.recordActivity({ kind: "tasks", summary: "Quick Sync finished" })
    a.recordActivity({ kind: "templates", summary: "Applied X", items: [{ title: "A", result: "applied" }], trigger: "logo" })

    const entries = a.readActivity()
    expect(entries.map((e) => e.summary)).toEqual(["Applied X", "Quick Sync finished"])
    expect(entries[0]).toMatchObject({ kind: "templates", level: "info", count: 1, trigger: "logo", items: [{ title: "A", result: "applied" }] })
    expect(a.latestActivityId()).toBe(entries[0]!.id)
  })

  it("filters by kind and by 'since'", async () => {
    const a = await load()
    a.recordActivity({ kind: "tasks", summary: "one" })
    const first = a.latestActivityId()
    a.recordActivity({ kind: "posters", summary: "two" })
    a.recordActivity({ kind: "tasks", summary: "three" })

    expect(a.readActivity({ kind: "tasks" }).map((e) => e.summary)).toEqual(["three", "one"])
    expect(a.readActivity({ since: first }).map((e) => e.summary)).toEqual(["three", "two"])
    expect(a.readActivity({ limit: 1 }).map((e) => e.summary)).toEqual(["three"])
  })

  it("keeps the true count but stores at most ACTIVITY_MAX_ITEMS items", async () => {
    const a = await load()
    const items = Array.from({ length: a.ACTIVITY_MAX_ITEMS + 5 }, (_, i) => ({ title: `T${i}` }))
    a.recordActivity({ kind: "templates", summary: "big", items })
    const [e] = a.readActivity()
    expect(e!.count).toBe(a.ACTIVITY_MAX_ITEMS + 5)
    expect(e!.items).toHaveLength(a.ACTIVITY_MAX_ITEMS)
  })

  it("trims to the newest ACTIVITY_MAX_ENTRIES", async () => {
    const a = await load()
    for (let i = 0; i < a.ACTIVITY_MAX_ENTRIES + 200; i++) a.recordActivity({ kind: "tasks", summary: `e${i}` })
    const all = a.readActivity({ limit: a.ACTIVITY_MAX_ENTRIES })
    expect(all.length).toBeLessThanOrEqual(a.ACTIVITY_MAX_ENTRIES)
    expect(all[0]!.summary).toBe(`e${a.ACTIVITY_MAX_ENTRIES + 199}`)
    expect(all.at(-1)!.summary).toBe("e200")
  })
})
