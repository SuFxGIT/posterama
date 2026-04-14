# Task Mutex Groups — Design Spec

**Date:** 2026-03-29
**Status:** ✅ Implemented

## Goal

Prevent concurrent execution of tasks that operate on the same data (e.g. `library-sync` and `library-resync` both calling `syncAllFolders`). When a task in a mutex group is triggered while another group member is already running, it waits for the blocker to finish then runs itself — avoiding wasted TMDB API calls, filesystem contention, and redundant DB writes.

---

## Problem

`TASK_HANDLERS` in `lib/scheduler.ts` maps task IDs to async handlers. `library-sync` and `library-resync` both call `syncAllFolders` (with `force: false` and `force: true` respectively). If both run concurrently:

- Both scan the same folders and fire TMDB API requests for overlapping titles
- Both write to `posterMatches` and `mediaItems` simultaneously (SQLite serialises at the DB level, so no corruption, but work is duplicated)
- No error is raised — the bug is silent

The existing same-task deduplication (attaching to `runPromises.get(id)`) does not cover cross-task conflicts.

---

## Design

### 1. Mutex group registry

Add a constant to `lib/scheduler.ts` above `TASK_HANDLERS`:

```ts
const TASK_MUTEX_GROUPS: Record<string, string> = {
  "library-sync":   "library",
  "library-resync": "library",
}
```

Any two tasks sharing the same group value are mutually exclusive. New tasks can be added to existing groups or new groups by editing this map.

**Current group membership rationale:**
- `library-sync` and `library-resync` share the `"library"` group because both call `syncAllFolders` and write to the same `posterMatches`/`mediaItems` rows.
- `clear-thumbnails`, `plex-recently-added`, and `plex-collection-sync` have **no group** — they operate on different data surfaces (thumb files, Plex API state, collection mappings) and do not conflict with sync tasks or each other.
- When adding a new task that writes to `posterMatches`, `mediaItems`, or calls `syncAllFolders`/`syncFolder`, add it to the `"library"` group.

### 2. Mutex check in `runTask`

Insert after the existing same-task deduplication check (the `if (existing) return existing` block):

```ts
// Mutex group: if another task in the same group is running, wait then run self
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

### 3. Behaviour

| Scenario | Result |
|----------|--------|
| `library-sync` triggered, nothing running | Runs immediately (unchanged) |
| `library-sync` triggered twice | Second call attaches to first (unchanged deduplication) |
| `library-resync` triggered while `library-sync` running | Waits, then runs itself after `library-sync` finishes |
| `library-sync` triggered while `library-resync` running | Waits, then runs itself after `library-resync` finishes |
| Cron fires `library-sync` while `library-resync` running | Same as above — cron calls `runTask` identically |
| Multiple callers trigger `library-sync` while `library-resync` running | All get the same chained promise (deduplication still works) |
| `library-resync` running → `library-sync` chains → second `library-sync` arrives | Second caller hits same-task deduplication and gets the existing chained promise |
| Blocker task is cancelled mid-run | The blocker's IIFE always resolves (never rejects — errors are caught internally). The waiter's `.then()` still fires and the waiter runs after the blocker settles. |

### 4. `lastRunAt` update

Because the waiting task runs itself after the blocker finishes (via a fresh `runTask(id)` call), the full task lifecycle executes: handler runs, DB is updated with `lastRunAt`/`lastRunStatus`. Both tasks get correct timestamps.

### 5. `isTaskRunning` and `cancelTask` behaviour during wait

`isTaskRunning(id)` returns `true` while a task is in `runPromises` — this includes the waiting (chained) state. So the UI correctly shows both tasks as "running" (one active, one queued) and both appear in the sidebar footer.

`cancelTask(id)` returns `false` while a task is in the chained (waiting) state — `controllers.get(id)` is `undefined` because the `AbortController` is only created when the task actually begins executing. The cancel button on the schedule page will be disabled when `running: true && !controllers.has(id)`... but the current UI only checks `task.running` to show the cancel button. This is a pre-existing limitation of the cancel UI and is out of scope for this spec — the waiting task will simply ignore cancel clicks until it starts executing.

---

## File Map

| File | Change |
|------|--------|
| `lib/scheduler.ts` | Add `TASK_MUTEX_GROUPS` constant; add mutex group check in `runTask` |

---

## Invariants

- Same-task deduplication is checked before mutex-group check — order matters
- Chained promise is stored in `runPromises` immediately so concurrent callers deduplicate against it
- The chained promise deletes itself from `runPromises` before calling `runTask(id)` recursively, so the recursive call does not see a stale entry (a fresh dedup-eligible entry is then created inside `runTask`)
- No identity check is needed: JS is single-threaded, so no other caller can replace `runPromises[id]` between `runPromises.set(id, chained)` and the `.then()` callback firing (same-task dedup prevents it)
- No changes to the API, schema, or UI
