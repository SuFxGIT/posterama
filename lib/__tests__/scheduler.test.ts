// @vitest-environment node
import { vi } from "vitest"

vi.mock("node-cron", () => ({
  schedule: vi.fn(() => ({ stop: vi.fn() })),
}))

vi.mock("drizzle-orm", () => ({
  eq: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: {
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({
          run: vi.fn(),
        })),
      })),
    })),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        all: vi.fn(() => []),
        where: vi.fn(() => ({
          get: vi.fn(() => ({ runAfterLibrarySync: 0 })),
        })),
      })),
    })),
  },
}))

vi.mock("@/lib/schema", () => ({
  scheduledTasks: {},
}))

vi.mock("@/lib/progress", () => ({
  setProgress: vi.fn(),
  clearProgress: vi.fn(),
}))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn() },
}))

vi.mock("@/lib/sync", () => ({
  syncAllFolders: vi.fn(),
}))

vi.mock("@/lib/thumbnails", () => ({
  clearThumbnails: vi.fn(),
}))

vi.mock("@/lib/plex-watcher", () => ({
  plexRecentlyAddedSync: vi.fn(),
}))

vi.mock("@/lib/plex-collection-sync", () => ({
  plexCollectionSync: vi.fn(),
}))

vi.mock("@/lib/normalize", () => ({
  normalizeFolders: vi.fn(),
}))

import { runTask, isTaskRunning, cancelTask } from "@/lib/scheduler"
import { syncAllFolders } from "@/lib/sync"
import { clearThumbnails } from "@/lib/thumbnails"
import { normalizeFolders } from "@/lib/normalize"

// Mocked task results resolve with undefined: the scheduler discards them.
type SyncResult = Awaited<ReturnType<typeof syncAllFolders>>
type ThumbnailResult = Awaited<ReturnType<typeof clearThumbnails>>
type NormalizeResult = Awaited<ReturnType<typeof normalizeFolders>>

// The scheduler stores state on global to survive HMR. Clear between tests
// using .clear() so the module's captured references stay valid.
const g = global as typeof globalThis & {
  _posteramaRunPromises?: Map<string, Promise<void>>
  _posteramaCancelControllers?: Map<string, AbortController>
  _posteramaJobs?: Map<string, unknown>
}

beforeEach(() => {
  g._posteramaRunPromises?.clear()
  g._posteramaCancelControllers?.clear()
  g._posteramaJobs?.clear()
  vi.clearAllMocks()
})

describe("runTask — same-task deduplication (existing behaviour)", () => {
  it("returns the same promise when the task is already running", async () => {
    let resolve!: () => void
    vi.mocked(syncAllFolders).mockImplementationOnce(
      () => new Promise<SyncResult>((r) => { resolve = () => r(undefined as unknown as SyncResult) })
    )
    const p1 = runTask("library-sync")
    const p2 = runTask("library-sync")
    expect(p1).toBe(p2)
    resolve()
    await p1
  })
})

describe("runTask — mutex groups", () => {
  it("library-resync waits for library-sync to finish before running", async () => {
    let resolveSyncFolders!: () => void
    vi.mocked(syncAllFolders)
      .mockImplementationOnce(() => new Promise<SyncResult>((r) => { resolveSyncFolders = () => r(undefined as unknown as SyncResult) }))
      .mockResolvedValueOnce(undefined as unknown as SyncResult)

    const syncPromise = runTask("library-sync")
    expect(isTaskRunning("library-sync")).toBe(true)

    const resyncPromise = runTask("library-resync")
    // waiter is stored in runPromises immediately — isTaskRunning reports true
    expect(isTaskRunning("library-resync")).toBe(true)
    // resync handler has not fired yet — sync is still blocking
    expect(vi.mocked(syncAllFolders)).toHaveBeenCalledTimes(1)

    resolveSyncFolders()
    await syncPromise
    await resyncPromise

    expect(vi.mocked(syncAllFolders)).toHaveBeenCalledTimes(2)
    expect(isTaskRunning("library-resync")).toBe(false)
  })

  it("library-sync waits for library-resync to finish before running", async () => {
    let resolveResync!: () => void
    vi.mocked(syncAllFolders)
      .mockImplementationOnce(() => new Promise<SyncResult>((r) => { resolveResync = () => r(undefined as unknown as SyncResult) }))
      .mockResolvedValueOnce(undefined as unknown as SyncResult)

    const resyncPromise = runTask("library-resync")
    expect(isTaskRunning("library-resync")).toBe(true)

    const syncPromise = runTask("library-sync")
    expect(isTaskRunning("library-sync")).toBe(true)
    expect(vi.mocked(syncAllFolders)).toHaveBeenCalledTimes(1)

    resolveResync()
    await resyncPromise
    await syncPromise

    expect(vi.mocked(syncAllFolders)).toHaveBeenCalledTimes(2)
    expect(isTaskRunning("library-sync")).toBe(false)
  })

  it("multiple callers of the waiting task receive the same chained promise", async () => {
    let resolveSyncFolders!: () => void
    vi.mocked(syncAllFolders)
      .mockImplementationOnce(() => new Promise<SyncResult>((r) => { resolveSyncFolders = () => r(undefined as unknown as SyncResult) }))
      .mockResolvedValueOnce(undefined as unknown as SyncResult)

    runTask("library-sync")
    const p1 = runTask("library-resync")
    const p2 = runTask("library-resync")
    expect(p1).toBe(p2)

    resolveSyncFolders()
    await p1
  })

  it("non-grouped tasks run concurrently without waiting for sync tasks", async () => {
    let resolveSyncFolders!: () => void
    vi.mocked(syncAllFolders).mockImplementationOnce(
      () => new Promise<SyncResult>((r) => { resolveSyncFolders = () => r(undefined as unknown as SyncResult) })
    )
    vi.mocked(clearThumbnails).mockResolvedValueOnce(undefined as unknown as ThumbnailResult)

    const syncPromise = runTask("library-sync")
    const thumbsPromise = runTask("clear-thumbnails")

    // clear-thumbnails runs and completes without waiting for library-sync
    await thumbsPromise
    expect(isTaskRunning("clear-thumbnails")).toBe(false)
    expect(isTaskRunning("library-sync")).toBe(true)

    resolveSyncFolders()
    await syncPromise
  })

  it("waiter still runs even if the blocker task is cancelled mid-run", async () => {
    let resolveSyncFolders!: () => void
    vi.mocked(syncAllFolders)
      .mockImplementationOnce(() => new Promise<SyncResult>((r) => { resolveSyncFolders = () => r(undefined as unknown as SyncResult) }))
      .mockResolvedValueOnce(undefined as unknown as SyncResult)

    const syncPromise = runTask("library-sync")
    const resyncPromise = runTask("library-resync")
    expect(isTaskRunning("library-resync")).toBe(true)

    // Cancel the blocker — the IIFE always resolves (errors/aborts are caught internally)
    cancelTask("library-sync")
    resolveSyncFolders()
    await syncPromise
    await resyncPromise

    // waiter executed despite blocker being cancelled
    expect(vi.mocked(syncAllFolders)).toHaveBeenCalledTimes(2)
    expect(isTaskRunning("library-resync")).toBe(false)
  })
})

describe("runTask — normalize-folders auto-run after library-sync", () => {
  it("fires normalize-folders when runAfterLibrarySync is set", async () => {
    vi.mocked(syncAllFolders).mockResolvedValue(undefined as unknown as SyncResult)
    vi.mocked(normalizeFolders).mockResolvedValue(undefined as unknown as NormalizeResult)

    // Mock db.select for the auto-run check: return { runAfterLibrarySync: 1 }
    const { db } = await import("@/lib/db")
    vi.mocked(db.select).mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          get: vi.fn().mockReturnValue({ runAfterLibrarySync: 1 }),
        }),
      }),
    } as unknown as ReturnType<typeof db.select>)

    await runTask("library-sync")
    // normalize-folders is fired with void — flush microtask queue
    await new Promise(process.nextTick)
    expect(normalizeFolders).toHaveBeenCalled()
  })

  it("does not fire normalize-folders when runAfterLibrarySync is 0", async () => {
    vi.mocked(syncAllFolders).mockResolvedValue(undefined as unknown as SyncResult)
    vi.mocked(normalizeFolders).mockResolvedValue(undefined as unknown as NormalizeResult)

    const { db } = await import("@/lib/db")
    vi.mocked(db.select).mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          get: vi.fn().mockReturnValue({ runAfterLibrarySync: 0 }),
        }),
      }),
    } as unknown as ReturnType<typeof db.select>)

    await runTask("library-sync")
    await new Promise(process.nextTick)
    expect(normalizeFolders).not.toHaveBeenCalled()
  })
})
