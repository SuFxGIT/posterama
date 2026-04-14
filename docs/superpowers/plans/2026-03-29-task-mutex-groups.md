# Task Mutex Groups Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: ✅ Implemented**

**Goal:** Prevent concurrent execution of tasks in the same mutex group (e.g. `library-sync` and `library-resync`) by making the later caller wait for the blocker to finish, then run itself.

**Architecture:** Add a `TASK_MUTEX_GROUPS` constant to `lib/scheduler.ts` mapping task IDs to group names. Inside `runTask`, after the same-task dedup check, detect if another group member is running, chain the waiter to run after the blocker resolves, and store the chained promise in `runPromises` immediately so concurrent callers deduplicate against it.

**Tech Stack:** TypeScript, Vitest

---

### Task 1: Add mutex group check to `runTask`

**Skills:** `none`

**Files:**
- Modify: `lib/scheduler.ts`
- Create: `lib/__tests__/scheduler.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `lib/__tests__/scheduler.test.ts` with the content below. The mocks are hoisted before all imports by Vitest — every external dependency of the scheduler is replaced so no real DB, sync, or cron code runs.

```typescript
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

import { runTask, isTaskRunning, cancelTask } from "@/lib/scheduler"
import { syncAllFolders } from "@/lib/sync"
import { clearThumbnails } from "@/lib/thumbnails"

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
      () => new Promise<any>((r) => { resolve = r })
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
      .mockImplementationOnce(() => new Promise<any>((r) => { resolveSyncFolders = r }))
      .mockResolvedValueOnce(undefined as any)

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
      .mockImplementationOnce(() => new Promise<any>((r) => { resolveResync = r }))
      .mockResolvedValueOnce(undefined as any)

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
      .mockImplementationOnce(() => new Promise<any>((r) => { resolveSyncFolders = r }))
      .mockResolvedValueOnce(undefined as any)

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
      () => new Promise<any>((r) => { resolveSyncFolders = r })
    )
    vi.mocked(clearThumbnails).mockResolvedValueOnce(undefined as any)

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
      .mockImplementationOnce(() => new Promise<any>((r) => { resolveSyncFolders = r }))
      .mockResolvedValueOnce(undefined as any)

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
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
npx vitest run lib/__tests__/scheduler.test.ts
```

Expected output: Multiple FAILs. The mutex group tests fail because `isTaskRunning("library-resync")` returns `false` (the waiter is not stored in `runPromises`), and `syncAllFolders` is called twice concurrently instead of sequentially.

- [ ] **Step 3: Implement `TASK_MUTEX_GROUPS` and the mutex check**

In `lib/scheduler.ts`, add the following constant **immediately above** the `TASK_HANDLERS` declaration:

```typescript
// Tasks sharing a group value are mutually exclusive — a later caller waits for the
// running group member to finish, then executes itself. See CLAUDE.md for group
// membership rationale and rules for adding new tasks to this map.
const TASK_MUTEX_GROUPS: Record<string, string> = {
  "library-sync":   "library",
  "library-resync": "library",
}
```

In `runTask`, insert the following block **immediately after** the `if (existing) return existing` block (and before `const controller = new AbortController()`):

```typescript
  // Mutex group: if another task in the same group is already running, chain this
  // task to run after the blocker resolves. The chained promise is stored in
  // runPromises immediately so concurrent callers deduplicate against it.
  const group = TASK_MUTEX_GROUPS[id]
  if (group) {
    const blockingId = Object.keys(TASK_MUTEX_GROUPS).find(
      (tid) => TASK_MUTEX_GROUPS[tid] === group && tid !== id && runPromises.has(tid)
    )
    if (blockingId) {
      const chained = runPromises.get(blockingId)!.then(() => {
        runPromises.delete(id)
        return runTask(id)
      })
      runPromises.set(id, chained)
      return chained
    }
  }
```

- [ ] **Step 4: Run the scheduler tests to verify they pass**

```bash
npx vitest run lib/__tests__/scheduler.test.ts
```

Expected output: All 6 tests PASS.

- [ ] **Step 5: Run the full test suite to check for regressions**

```bash
npx vitest run
```

Expected output: All tests PASS (no regressions).

- [ ] **Step 6: Commit**

```bash
git add lib/__tests__/scheduler.test.ts lib/scheduler.ts
git commit -m "feat: add task mutex groups to prevent concurrent library sync"
```
