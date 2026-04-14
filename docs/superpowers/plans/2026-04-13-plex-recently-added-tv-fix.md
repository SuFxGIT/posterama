# Fix `fetchRecentlyAdded` TV Mode Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: ✅ Implemented**

**Goal:** Fix `fetchRecentlyAdded` in `lib/plex.ts` so it correctly fetches recently-added TV shows using a two-pass approach (shows for TMDB GUID resolution, episodes for file paths), and extract the shared Pass 1 logic into a `buildShowRatingKeyMap` helper used by both `fetchRecentlyAdded` and `fetchPlexTmdbMap`.

**Architecture:** Two-pass strategy — Pass 1 fetches show items (`type=2`) to build a `Map<ratingKey, tmdbId>` with no `addedAt` filter (shows added long ago may have new episodes); Pass 2 fetches episode items (`type=4`) with an `addedAt>>=` filter using raw URL construction (to avoid percent-encoding `>>=`). The show TMDB ID is resolved by joining on `grandparentRatingKey`. `fetchPlexTmdbMap` TV Pass 1 is refactored to call the same shared helper.

**Tech Stack:** TypeScript 5 (strict), `lib/plex.ts`, vitest

**Spec:** `docs/superpowers/specs/2026-04-13-plex-recently-added-tv-fix-design.md`

---

## File Map

| File | Change |
|------|--------|
| `lib/plex.ts` | Add private `buildShowRatingKeyMap`; rewrite `fetchRecentlyAdded` TV branch; refactor `fetchPlexTmdbMap` Pass 1 |
| `lib/__tests__/plex.test.ts` | Add `describe("fetchRecentlyAdded")` suite; add import for `fetchRecentlyAdded` |

---

## Task 1: Add `buildShowRatingKeyMap` helper and tests

**Skills:** none

**Files:**
- Modify: `lib/plex.ts` (add helper before `fetchPlexTmdbMap`)
- Modify: `lib/__tests__/plex.test.ts` (add test suite)

- [ ] **Step 1: Add `fetchRecentlyAdded` to the import in the test file**

Open `lib/__tests__/plex.test.ts`. The current import on line 8 is:
```ts
import { fetchPagedItems, fetchPlexTmdbMap } from "@/lib/plex"
```
Change it to:
```ts
import { fetchPagedItems, fetchPlexTmdbMap, fetchRecentlyAdded } from "@/lib/plex"
```

- [ ] **Step 2: Write the failing test for `buildShowRatingKeyMap` (via `fetchPlexTmdbMap` refactor)**

`buildShowRatingKeyMap` is private, so it is tested indirectly via `fetchPlexTmdbMap`. The existing `fetchPlexTmdbMap — tv` tests already cover this path (they will pass once the refactor is done). Skip adding a direct test — the helper will be covered by Task 2's `fetchPlexTmdbMap` regression.

- [ ] **Step 3: Add `buildShowRatingKeyMap` to `lib/plex.ts`**

Insert this private function immediately before the `fetchPlexTmdbMap` JSDoc comment (anchor: `/** \n * Fetches metadata...`). Use `replace_string_in_file` to prepend it to that JSDoc.

```ts
/**
 * Fetches all TV show items from a Plex library section (type=2) and returns
 * a map of ratingKey → TMDB ID. Only shows with a tmdb:// GUID are included.
 * No addedAt filter — all shows must be fetched regardless of age because an
 * old show may have a recently-added episode.
 */
async function buildShowRatingKeyMap(
  baseUrl: string,
  token: string,
  libraryKey: string
): Promise<Map<string, number>> {
  const map = new Map<string, number>()
  let offset = 0
  let total = Infinity

  while (offset < total) {
    const { total: t, metadata } = await fetchPlexPage(
      baseUrl, token, libraryKey,
      { type: "2", includeGuids: "1" },
      offset
    )
    total = t

    for (const item of metadata) {
      if (!item.ratingKey) continue
      const tmdbId = parseTmdbGuid((item.Guid ?? []).map((g) => g.id))
      if (tmdbId !== null) map.set(item.ratingKey, tmdbId)
    }

    offset += metadata.length
    if (metadata.length === 0) break
  }

  return map
}
```

- [ ] **Step 4: Run existing `fetchPlexTmdbMap — tv` tests to confirm they still pass**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/plex.test.ts
```

Expected: all tests pass (no code changes to `fetchPlexTmdbMap` yet — this confirms the helper compiled correctly).

- [ ] **Step 5: Commit**

```bash
git add lib/plex.ts lib/__tests__/plex.test.ts
git commit -m "feat: add buildShowRatingKeyMap private helper"
```

---

## Task 2: Refactor `fetchPlexTmdbMap` Pass 1 to use `buildShowRatingKeyMap`

**Skills:** none

**Files:**
- Modify: `lib/plex.ts` (lines inside the `else` TV branch of `fetchPlexTmdbMap`)

- [ ] **Step 1: Replace Pass 1 inline loop in `fetchPlexTmdbMap`**

In `lib/plex.ts`, inside `fetchPlexTmdbMap`, find the TV branch. Replace **exactly** the following block (from the `// TV mode: two-pass` comment through the closing `}` of the inner Pass 1 bare block — stopping **before** the `if (pendingRatingKeys.size === 0) continue` line that immediately follows):

```ts
      // TV mode: two-pass
      // Pass 1 — fetch show items (type=2) for ratingKey → tmdbId mapping
      const ratingKeyMap = new Map<string, number>()
      const pendingRatingKeys = new Set<string>()
      {
        let offset = 0
        let total = Infinity
        while (offset < total) {
          const { total: t, metadata } = await fetchPlexPage(
            baseUrl, token, key,
            { type: "2", includeGuids: "1" },
            offset
          )
          total = t

          for (const item of metadata) {
            if (!item.ratingKey) continue
            pendingRatingKeys.add(item.ratingKey)
            const tmdbId = parseTmdbGuid((item.Guid ?? []).map((g) => g.id))
            if (tmdbId !== null) ratingKeyMap.set(item.ratingKey, tmdbId)
          }

          offset += metadata.length
          if (metadata.length === 0) break
        }
      }
```

Replace with:

```ts
      // TV mode: two-pass
      // Pass 1 — build ratingKey → tmdbId map for all shows in this library
      const ratingKeyMap = await buildShowRatingKeyMap(baseUrl, token, key)
      // pendingRatingKeys seeds Pass 2's early-exit with TMDB-matched shows only.
      // Non-TMDB shows are excluded — they were never emitted anyway.
      const pendingRatingKeys = new Set(ratingKeyMap.keys())
```

The `if (pendingRatingKeys.size === 0) continue` line immediately after this block must remain untouched.

- [ ] **Step 2: Run `fetchPlexTmdbMap` tests to verify no regression**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/plex.test.ts
```

Expected: all existing tests (including `fetchPlexTmdbMap — tv`) pass.

- [ ] **Step 3: Commit**

```bash
git add lib/plex.ts
git commit -m "refactor: fetchPlexTmdbMap Pass 1 uses buildShowRatingKeyMap"
```

---

## Task 3: Rewrite `fetchRecentlyAdded` TV mode + tests

**Skills:** none

**Files:**
- Modify: `lib/plex.ts` (`fetchRecentlyAdded` function body)
- Modify: `lib/__tests__/plex.test.ts` (new test suite)

- [ ] **Step 1: Write failing tests for `fetchRecentlyAdded` TV mode**

Append two new `describe` blocks at the end of `lib/__tests__/plex.test.ts` (both `fetchRecentlyAdded — tv` and `fetchRecentlyAdded — movie`):

```ts
// ---------------------------------------------------------------------------
// fetchRecentlyAdded
// ---------------------------------------------------------------------------

describe("fetchRecentlyAdded — tv", () => {
  it("pass 1 uses type=2 with no addedAt, pass 2 uses type=4 with addedAt", async () => {
    const mockFetch = makeSequentialFetchMock([
      // pass 1: one show
      {
        totalSize: 1,
        Metadata: [{ ratingKey: "55", Guid: [{ id: "tmdb://1396" }] }],
      },
      // pass 2: one episode matching that show
      {
        totalSize: 1,
        Metadata: [{
          grandparentRatingKey: "55",
          Media: [{ Part: [{ file: "/TV/Breaking Bad (2008)/Season 1/S01E01.mkv" }] }],
        }],
      },
    ])
    vi.stubGlobal("fetch", mockFetch)

    await fetchRecentlyAdded("http://plex", "token", "1", 1700000000, "tv")

    const pass1Url: string = mockFetch.mock.calls[0][0]
    const pass2Url: string = mockFetch.mock.calls[1][0]

    // pass 1: type=2, no addedAt
    expect(pass1Url).toContain("type=2")
    expect(pass1Url).not.toContain("addedAt")

    // pass 2: type=4, with addedAt>>=
    expect(pass2Url).toContain("type=4")
    expect(pass2Url).toContain("addedAt>>=1700000000")
  })

  it("returns correct dirName and show-level TMDB GUID string", async () => {
    const mockFetch = makeSequentialFetchMock([
      {
        totalSize: 1,
        Metadata: [{ ratingKey: "55", Guid: [{ id: "tmdb://1396" }] }],
      },
      {
        totalSize: 1,
        Metadata: [{
          grandparentRatingKey: "55",
          Media: [{ Part: [{ file: "/TV/Breaking Bad (2008)/Season 1/S01E01.mkv" }] }],
        }],
      },
    ])
    vi.stubGlobal("fetch", mockFetch)

    const result = await fetchRecentlyAdded("http://plex", "token", "1", 0, "tv")

    expect(result).toHaveLength(1)
    expect(result[0].dirName).toBe("Breaking Bad (2008)")
    expect(result[0].guids).toEqual(["tmdb://1396"])
  })

  it("deduplicates multiple episodes from the same show", async () => {
    const mockFetch = makeSequentialFetchMock([
      {
        totalSize: 1,
        Metadata: [{ ratingKey: "55", Guid: [{ id: "tmdb://1396" }] }],
      },
      {
        totalSize: 2,
        Metadata: [
          {
            grandparentRatingKey: "55",
            Media: [{ Part: [{ file: "/TV/Breaking Bad (2008)/Season 1/S01E01.mkv" }] }],
          },
          {
            grandparentRatingKey: "55",
            Media: [{ Part: [{ file: "/TV/Breaking Bad (2008)/Season 1/S01E02.mkv" }] }],
          },
        ],
      },
    ])
    vi.stubGlobal("fetch", mockFetch)

    const result = await fetchRecentlyAdded("http://plex", "token", "1", 0, "tv")

    expect(result).toHaveLength(1)
    expect(result[0].dirName).toBe("Breaking Bad (2008)")
  })

  it("emits guids=[] when episode has no matching show in the ratingKey map", async () => {
    const mockFetch = makeSequentialFetchMock([
      // pass 1: no shows (or show has no TMDB GUID)
      { totalSize: 0, Metadata: [] },
      // pass 2: one episode with unknown grandparentRatingKey
      {
        totalSize: 1,
        Metadata: [{
          grandparentRatingKey: "99",
          Guid: [{ id: "tmdb://999999" }],  // episode GUID — must NOT be used
          Media: [{ Part: [{ file: "/TV/Unknown Show/Season 1/S01E01.mkv" }] }],
        }],
      },
    ])
    vi.stubGlobal("fetch", mockFetch)

    const result = await fetchRecentlyAdded("http://plex", "token", "1", 0, "tv")

    expect(result).toHaveLength(1)
    expect(result[0].dirName).toBe("Unknown Show")
    expect(result[0].guids).toEqual([])  // no episode GUID leak
  })
})

describe("fetchRecentlyAdded — movie", () => {
  it("uses type=1 and applies addedAt filter in a single pass", async () => {
    const mockFetch = makeFetchMock([{
      page: {
        totalSize: 1,
        Metadata: [{
          Guid: [{ id: "tmdb://105" }],
          Media: [{ Part: [{ file: "/Movies/Back to the Future (1985)/bttf.mkv" }] }],
        }],
      },
    }])
    vi.stubGlobal("fetch", mockFetch)

    const result = await fetchRecentlyAdded("http://plex", "token", "1", 1700000000, "movie")

    const url: string = mockFetch.mock.calls[0][0]
    expect(url).toContain("type=1")
    expect(url).toContain("addedAt>>=1700000000")
    expect(result).toHaveLength(1)
    expect(result[0].dirName).toBe("Back to the Future (1985)")
    expect(result[0].guids).toEqual(["tmdb://105"])

    // single pass — only one fetch call
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})
```

- [ ] **Step 2: Run tests to confirm they fail (expected)**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/plex.test.ts 2>&1 | tail -30
```

Expected: new `fetchRecentlyAdded` tests fail. Existing tests still pass.

- [ ] **Step 3: Rewrite `fetchRecentlyAdded` in `lib/plex.ts`**

Replace the entire function (signature + body). The `oldString` is the full current function — from the JSDoc comment through the closing `}`. Use this exact oldString:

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
      const dirName = dirNameFromFile(file, folderType)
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

Replace it with the new implementation. The movie path (raw URL while-loop with `addedAt>>=`) stays identical. The TV path changes from a single-pass loop to the two-pass approach:

```ts
export async function fetchRecentlyAdded(
  baseUrl: string,
  token: string,
  libraryKey: string,
  sinceSeconds: number,
  folderType: "movie" | "tv"
): Promise<Array<{ dirName: string; guids: string[] }>> {
  // Movie path: single-pass, type=1, raw URL to preserve addedAt>>= operator.
  if (folderType === "movie") {
    const results: Array<{ dirName: string; guids: string[] }> = []
    let offset = 0

    while (true) {
      const params = new URLSearchParams({
        type: "1",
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
        results.push({
          dirName: dirNameFromFile(file, "movie"),
          guids: (item.Guid ?? []).map((g) => g.id),
        })
      }

      if (metadata.length < PAGE_SIZE) break
      offset += metadata.length
    }

    return results
  }

  // TV path: two-pass.
  // Pass 1 — build ratingKey → tmdbId map for ALL shows (no addedAt filter).
  const ratingKeyMap = await buildShowRatingKeyMap(baseUrl, token, libraryKey)

  // Pass 2 — fetch recently-added episodes (type=4) with addedAt filter.
  // Raw URL construction preserves the >>= operator (URLSearchParams would encode it).
  const results: Array<{ dirName: string; guids: string[] }> = []
  let offset = 0

  while (true) {
    const params = new URLSearchParams({
      type: "4",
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

      const dirName = dirNameFromFile(file, "tv")

      // Resolve show-level TMDB GUID via grandparentRatingKey.
      // Do NOT fall back to episode-level GUIDs — episode TMDB IDs ≠ show TMDB IDs.
      const tmdbId = item.grandparentRatingKey
        ? ratingKeyMap.get(item.grandparentRatingKey)
        : undefined
      const guids = tmdbId !== undefined ? [`tmdb://${tmdbId}`] : []

      results.push({ dirName, guids })
    }

    if (metadata.length < PAGE_SIZE) break
    offset += metadata.length
  }

  // Deduplicate by show folder. addedAt:desc means first occurrence = most recent episode.
  const seen = new Set<string>()
  return results.filter((item) => {
    if (seen.has(item.dirName)) return false
    seen.add(item.dirName)
    return true
  })
}
```

- [ ] **Step 4: Run all plex tests**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/plex.test.ts
```

Expected: all tests pass, including the new `fetchRecentlyAdded` suite.

- [ ] **Step 5: Run typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add lib/plex.ts lib/__tests__/plex.test.ts
git commit -m "fix: fetchRecentlyAdded TV uses two-pass episode approach

- Add buildShowRatingKeyMap private helper (Pass 1: shows, type=2, no addedAt)
- Rewrite TV path to fetch episodes (Pass 2: type=4, addedAt filter)
- Resolve show TMDB GUID via grandparentRatingKey join
- Refactor fetchPlexTmdbMap Pass 1 to use shared helper"
```

---

## Task 4: Run full test suite and verify

**Skills:** none

**Files:** none

- [ ] **Step 1: Run all tests**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run
```

Expected: all tests pass.

- [ ] **Step 2: Delete the reminder doc (bug is fixed)**

```bash
git rm docs/reminders/plex-recently-added-tv-bug.md
git commit -m "docs: remove resolved plex-recently-added-tv-bug reminder"
```
