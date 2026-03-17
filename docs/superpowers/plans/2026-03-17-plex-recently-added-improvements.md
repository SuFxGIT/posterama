# Plex Recently Added Improvements Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix `plexRecentlyAddedSync` with server-side timestamp filtering, a 10-minute boundary buffer, and correct TV episode handling with deduplication.

**Architecture:** Two targeted edits — `lib/plex.ts` changes the fetch function's endpoint, adds a `folderType` param, fixes TV `dirName` derivation, removes client-side early-exit, and adds TV deduplication; `lib/plex-watcher.ts` adds the 10-min buffer and threads `folder.type` through to the fetch call. No schema, API, or UI changes.

**Tech Stack:** TypeScript (strict), Node.js `path` module (`basename`, `dirname`), native `fetch`

---

## Chunk 1: Update `fetchRecentlyAdded` in `lib/plex.ts`

### Task 1: Rewrite `fetchRecentlyAdded`

**Skills:** `none`

**Files:**
- Modify: `lib/plex.ts:68-113`

The function currently uses `/recentlyAdded`, client-side cutoff (`doneEarly`), wrong TV path depth, and has no deduplication. Replace it entirely with the spec's approach.

**Current function** (lines 68–113 of `lib/plex.ts`):
```ts
export async function fetchRecentlyAdded(
  baseUrl: string,
  token: string,
  libraryKey: string,
  sinceSeconds: number
): Promise<Array<{ dirName: string; guids: string[] }>> {
  const results: Array<{ dirName: string; guids: string[] }> = []
  let offset = 0

  while (true) {
    const url = new URL(`${baseUrl}/library/sections/${libraryKey}/recentlyAdded`)
    url.searchParams.set("X-Plex-Container-Start", String(offset))
    url.searchParams.set("X-Plex-Container-Size", String(PAGE_SIZE))
    url.searchParams.set("includeGuids", "1")

    const res = await fetch(url.toString(), {
      headers: { "X-Plex-Token": token, Accept: "application/json" },
      signal: AbortSignal.timeout(30000),
    })

    if (!res.ok) {
      throw new Error(`Plex returned HTTP ${res.status} for library ${libraryKey}`)
    }

    const data = (await res.json()) as PlexAllResponse
    const metadata = data.MediaContainer.Metadata ?? []

    let doneEarly = false
    for (const item of metadata) {
      if (item.addedAt != null && item.addedAt <= sinceSeconds) {
        doneEarly = true
        break
      }
      const file = item.Media?.[0]?.Part?.[0]?.file
      if (!file) continue
      const dirName = basename(dirname(file))
      const guids = (item.Guid ?? []).map((g) => g.id)
      results.push({ dirName, guids })
    }

    if (doneEarly || metadata.length < PAGE_SIZE) break
    offset += metadata.length
  }

  return results
}
```

- [ ] **Step 1: Replace `fetchRecentlyAdded`**

  Replace the entire function (lines 68–113) with:

  ```ts
  /**
   * Fetches items added to a Plex library section after `sinceSeconds` (epoch seconds).
   * Uses server-side `addedAt>>=` filtering and the /all endpoint.
   * For TV sections, deduplicates by show folder (keeps the newest episode per show).
   */
  export async function fetchRecentlyAdded(
    baseUrl: string,
    token: string,
    libraryKey: string,
    sinceSeconds: number,
    folderType: "movie" | "tv"
  ): Promise<Array<{ dirName: string; guids: string[] }>> {
    const plexType = folderType === "movie" ? 1 : 2
    const results: Array<{ dirName: string; guids: string[] }> = []
    let offset = 0

    while (true) {
      // Build base URL with URLSearchParams, then append addedAt>>= as a raw string
      // because URLSearchParams would percent-encode >>= as %3E%3E%3D, breaking the filter.
      const params = new URLSearchParams({
        type: String(plexType),
        sort: "addedAt:desc",
        includeGuids: "1",
        "X-Plex-Container-Start": String(offset),
        "X-Plex-Container-Size": String(PAGE_SIZE),
      })
      const url = `${baseUrl}/library/sections/${libraryKey}/all?${params.toString()}&addedAt>>=${sinceSeconds}`

      const res = await fetch(url, {
        headers: { "X-Plex-Token": token, Accept: "application/json" },
        signal: AbortSignal.timeout(30000),
      })

      if (!res.ok) {
        throw new Error(`Plex returned HTTP ${res.status} for library ${libraryKey}`)
      }

      const data = (await res.json()) as PlexAllResponse
      const metadata = data.MediaContainer.Metadata ?? []

      for (const item of metadata) {
        const file = item.Media?.[0]?.Part?.[0]?.file
        if (!file) continue
        // Movies: parent folder. TV episodes: grandparent folder = show folder.
        const dirName = folderType === "movie"
          ? basename(dirname(file))
          : basename(dirname(dirname(file)))
        const guids = (item.Guid ?? []).map((g) => g.id)
        results.push({ dirName, guids })
      }

      if (metadata.length < PAGE_SIZE) break
      offset += metadata.length
    }

    // Deduplicate TV by show folder — Plex returns addedAt:desc so the first
    // occurrence of each show is the most recently added episode.
    if (folderType === "tv") {
      const seen = new Set<string>()
      return results.filter((item) => {
        if (seen.has(item.dirName)) return false
        seen.add(item.dirName)
        return true
      })
    }

    return results
  }
  ```

- [ ] **Step 2: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors involving `fetchRecentlyAdded`. (The watcher call site will error until Task 2 is done — that's expected.)

---

## Chunk 2: Update `plex-watcher.ts` + commit

### Task 2: Add boundary buffer and pass `folderType`

**Skills:** `none`

**Files:**
- Modify: `lib/plex-watcher.ts:36-38` (sinceSeconds)
- Modify: `lib/plex-watcher.ts:63` (fetchRecentlyAdded call)

- [ ] **Step 1: Add 10-minute buffer to `sinceSeconds`**

  In `lib/plex-watcher.ts`, change lines 36–38:

  ```ts
  // Before
  const sinceSeconds = taskRow?.lastRunAt
    ? Math.floor(taskRow.lastRunAt / 1000)
    : Math.floor(Date.now() / 1000) - 86400 // fallback: last 24 h on first run
  ```

  ```ts
  // After
  const sinceSeconds = taskRow?.lastRunAt
    ? Math.floor(taskRow.lastRunAt / 1000) - 600   // lastRunAt is ms; convert to sec, subtract 10-min buffer
    : Math.floor(Date.now() / 1000) - 86400         // fallback: last 24 h on first run
  ```

- [ ] **Step 2: Pass `folder.type` to `fetchRecentlyAdded`**

  On line 63 of `lib/plex-watcher.ts`, change:

  ```ts
  // Before
  const items = await fetchRecentlyAdded(plexUrl, plexToken, key, sinceSeconds)
  ```

  ```ts
  // After
  const items = await fetchRecentlyAdded(plexUrl, plexToken, key, sinceSeconds, folder.type)
  ```

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: zero errors.

- [ ] **Step 4: Commit**

  ```bash
  git add lib/plex.ts lib/plex-watcher.ts
  git commit -m "feat: server-side plex filter, TV episode deduplication, 10-min boundary buffer"
  ```

- [ ] **Step 5: Commit the spec and plan docs**

  ```bash
  git add docs/superpowers/specs/2026-03-17-plex-recently-added-improvements-design.md \
          docs/superpowers/plans/2026-03-17-plex-recently-added-improvements.md
  git commit -m "docs: plex recently added improvements spec and plan"
  ```
