# TV Folder Creation from Plex — Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: ✅ Implemented**

**Spec:** `docs/superpowers/specs/2026-03-29-tv-folder-creation.md`

**Goal:** Fix TV library support in `fetchPagedItems` and `fetchPlexTmdbMap`. Extract a shared `dirNameFromFile` helper. Update two callers to pass `folder.type`.

**Architecture:** Add a private `dirNameFromFile(file, folderType)` helper to `lib/plex.ts` that centralises the `dirname` depth logic. Extend `fetchPagedItems` with an explicit `type` param (1 for movies, 4 for TV episodes). Give `fetchPlexTmdbMap` a `folderType` param — movie mode delegates to `fetchPagedItems` unchanged; TV mode adds a two-pass loop (pass 1: `type=2` show GUIDs; pass 2: `type=4` episodes for file paths) with early-exit once all shows are covered. Two call sites are updated to pass `folder.type`.

**Tech Stack:** TypeScript, Vitest

---

### Task 1: Update `lib/plex.ts` and create `lib/__tests__/plex.test.ts`

**Skills:** `test-driven-development`

**Files:**
- Modify: `lib/plex.ts`
- Create: `lib/__tests__/plex.test.ts`

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `.agents/skills/test-driven-development/SKILL.md`

- [ ] **Step 2: Write the failing tests**

Create `lib/__tests__/plex.test.ts`:

```typescript
// @vitest-environment node
import { vi, describe, it, expect, beforeEach } from "vitest"

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}))

import { fetchPagedItems, fetchPlexTmdbMap } from "@/lib/plex"

type MockPage = { totalSize: number; Metadata: unknown[] }

function makeFetchMock(responses: { url?: RegExp; page: MockPage }[]) {
  return vi.fn().mockImplementation(async (url: string) => {
    const match = responses.find((r) => !r.url || r.url.test(url))
    const page = match?.page ?? { totalSize: 0, Metadata: [] }
    return { ok: true, json: async () => ({ MediaContainer: page }) }
  })
}

function makeSequentialFetchMock(pages: MockPage[]) {
  let call = 0
  return vi.fn().mockImplementation(async () => {
    const page = pages[call++] ?? { totalSize: 0, Metadata: [] }
    return { ok: true, json: async () => ({ MediaContainer: page }) }
  })
}

beforeEach(() => {
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// fetchPagedItems
// ---------------------------------------------------------------------------

describe("fetchPagedItems — movie", () => {
  it("sends type=1 in URL", async () => {
    const mockFetch = makeFetchMock([{ page: { totalSize: 0, Metadata: [] } }])
    vi.stubGlobal("fetch", mockFetch)

    await fetchPagedItems("http://plex", "token", "1", 0, 200, "movie")

    expect(mockFetch.mock.calls[0][0]).toContain("type=1")
  })

  it("returns dirName as parent folder of file path", async () => {
    vi.stubGlobal("fetch", makeFetchMock([{
      page: {
        totalSize: 1,
        Metadata: [{
          Guid: [{ id: "tmdb://105" }],
          Media: [{ Part: [{ file: "/media/Movies/Back to the Future (1985)/bttf.mkv" }] }],
        }],
      },
    }]))

    const { items, total } = await fetchPagedItems("http://plex", "token", "1", 0, 200, "movie")
    expect(total).toBe(1)
    expect(items).toHaveLength(1)
    expect(items[0].dirName).toBe("Back to the Future (1985)")
    expect(items[0].guids).toEqual(["tmdb://105"])
  })

  it("skips items with no file path", async () => {
    vi.stubGlobal("fetch", makeFetchMock([{
      page: { totalSize: 1, Metadata: [{ Guid: [], Media: [] }] },
    }]))

    const { items } = await fetchPagedItems("http://plex", "token", "1", 0, 200, "movie")
    expect(items).toHaveLength(0)
  })
})

describe("fetchPagedItems — tv", () => {
  it("sends type=4 in URL", async () => {
    const mockFetch = makeFetchMock([{ page: { totalSize: 0, Metadata: [] } }])
    vi.stubGlobal("fetch", mockFetch)

    await fetchPagedItems("http://plex", "token", "2", 0, 200, "tv")

    expect(mockFetch.mock.calls[0][0]).toContain("type=4")
  })

  it("returns show folder name (grandparent of episode file)", async () => {
    vi.stubGlobal("fetch", makeFetchMock([{
      page: {
        totalSize: 2,
        Metadata: [
          {
            Guid: [{ id: "tmdb://1396" }],
            Media: [{ Part: [{ file: "/media/TV/Breaking Bad (2008)/Season 1/S01E01.mkv" }] }],
          },
          {
            Guid: [{ id: "tmdb://1396" }],
            Media: [{ Part: [{ file: "/media/TV/Breaking Bad (2008)/Season 1/S01E02.mkv" }] }],
          },
        ],
      },
    }]))

    const { items, total } = await fetchPagedItems("http://plex", "token", "2", 0, 200, "tv")
    expect(total).toBe(2)
    expect(items).toHaveLength(2)
    // dedup is caller's job — both episodes return same show folder
    expect(items[0].dirName).toBe("Breaking Bad (2008)")
    expect(items[1].dirName).toBe("Breaking Bad (2008)")
  })
})

// ---------------------------------------------------------------------------
// fetchPlexTmdbMap
// ---------------------------------------------------------------------------

describe("fetchPlexTmdbMap — movie", () => {
  it("sends type=1 (via fetchPagedItems) and returns dirName→tmdbId map", async () => {
    const mockFetch = makeFetchMock([{
      page: {
        totalSize: 1,
        Metadata: [{
          Guid: [{ id: "tmdb://105" }],
          Media: [{ Part: [{ file: "/media/Movies/Back to the Future (1985)/bttf.mkv" }] }],
        }],
      },
    }])
    vi.stubGlobal("fetch", mockFetch)

    const map = await fetchPlexTmdbMap("http://plex", "token", ["1"], "movie")
    expect(map).toEqual({ "Back to the Future (1985)": 105 })
    expect(mockFetch.mock.calls[0][0]).toContain("type=1")
  })
})

describe("fetchPlexTmdbMap — tv", () => {
  it("pass 1 uses type=2, pass 2 uses type=4", async () => {
    const mockFetch = makeSequentialFetchMock([
      // pass 1: one show
      {
        totalSize: 1,
        Metadata: [{
          ratingKey: "55",
          Guid: [{ id: "tmdb://1396" }],
        }],
      },
      // pass 2: one episode for that show
      {
        totalSize: 1,
        Metadata: [{
          grandparentRatingKey: "55",
          Media: [{ Part: [{ file: "/media/TV/Breaking Bad (2008)/Season 1/S01E01.mkv" }] }],
        }],
      },
    ])
    vi.stubGlobal("fetch", mockFetch)

    const map = await fetchPlexTmdbMap("http://plex", "token", ["2"], "tv")

    expect(map).toEqual({ "Breaking Bad (2008)": 1396 })
    expect(mockFetch.mock.calls[0][0]).toContain("type=2")
    expect(mockFetch.mock.calls[1][0]).toContain("type=4")
  })

  it("exits pass 2 early once all shows are covered", async () => {
    // 2 shows, episodes grouped by grandparentRatingKey (sorted)
    const mockFetch = makeSequentialFetchMock([
      // pass 1
      {
        totalSize: 2,
        Metadata: [
          { ratingKey: "10", Guid: [{ id: "tmdb://1396" }] },
          { ratingKey: "20", Guid: [{ id: "tmdb://1399" }] },
        ],
      },
      // pass 2, page 1: one episode per show — covers both shows
      {
        totalSize: 6,  // 6 total episodes exist
        Metadata: [
          {
            grandparentRatingKey: "10",
            Media: [{ Part: [{ file: "/TV/Show A (2000)/Season 1/S01E01.mkv" }] }],
          },
          {
            grandparentRatingKey: "20",
            Media: [{ Part: [{ file: "/TV/Show B (2001)/Season 1/S01E01.mkv" }] }],
          },
        ],
      },
      // pass 2, page 2 should never be fetched
    ])
    vi.stubGlobal("fetch", mockFetch)

    const map = await fetchPlexTmdbMap("http://plex", "token", ["2"], "tv")

    expect(map).toEqual({ "Show A (2000)": 1396, "Show B (2001)": 1399 })
    // Only 2 fetch calls: pass1 page1 + pass2 page1 (no pass2 page2)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it("skips a show with no tmdb GUID but still drains it from pending set", async () => {
    const mockFetch = makeSequentialFetchMock([
      // pass 1: show with no tmdb GUID, show with tmdb GUID
      {
        totalSize: 2,
        Metadata: [
          { ratingKey: "10", Guid: [] },                       // no tmdb
          { ratingKey: "20", Guid: [{ id: "tmdb://1396" }] },
        ],
      },
      // pass 2: one episode per show
      {
        totalSize: 2,
        Metadata: [
          {
            grandparentRatingKey: "10",
            Media: [{ Part: [{ file: "/TV/No GUID Show/Season 1/S01E01.mkv" }] }],
          },
          {
            grandparentRatingKey: "20",
            Media: [{ Part: [{ file: "/TV/Breaking Bad (2008)/Season 1/S01E01.mkv" }] }],
          },
        ],
      },
    ])
    vi.stubGlobal("fetch", mockFetch)

    const map = await fetchPlexTmdbMap("http://plex", "token", ["2"], "tv")

    // Show without GUID is not in map, but early-exit still works (only 2 calls)
    expect(map).toEqual({ "Breaking Bad (2008)": 1396 })
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })
})
```

- [ ] **Step 3: Run tests to confirm they fail**

```bash
docker exec posterama-dev npx vitest run lib/__tests__/plex.test.ts 2>&1 | tail -20
```

Expected: Multiple FAILs.

- [ ] **Step 4: Implement changes in `lib/plex.ts`**

**4a — Add `grandparentRatingKey` to `PlexMetadata` type:**

Replace:
```typescript
type PlexMetadata = {
  ratingKey?: string
  title?: string
  summary?: string
  addedAt?: number
  Guid?: PlexGuid[]
  Media?: Array<{ Part?: Array<{ file?: string }> }>
}
```
With:
```typescript
type PlexMetadata = {
  ratingKey?: string
  title?: string
  summary?: string
  addedAt?: number
  grandparentRatingKey?: string
  Guid?: PlexGuid[]
  Media?: Array<{ Part?: Array<{ file?: string }> }>
}
```

**4b — Add `dirNameFromFile` helper (after `parseTmdbGuid`, before `fetchPagedItems`):**

```typescript
function dirNameFromFile(file: string, folderType: "movie" | "tv"): string {
  return folderType === "movie"
    ? basename(dirname(file))
    : basename(dirname(dirname(file)))
}
```

**4c — Add `fetchPlexPage` helper (after `PAGE_SIZE` constant, before `fetchPagedItems`):**

This private helper owns all raw-fetch boilerplate — URL construction, headers, timeout, error check, and JSON parsing. Both `fetchPagedItems` and the TV two-pass loop in `fetchPlexTmdbMap` call it, so there is exactly one place where a Plex page is fetched.

```typescript
/** Low-level: fetches one page from /library/sections/{key}/all. */
async function fetchPlexPage(
  baseUrl: string,
  token: string,
  key: string,
  params: Record<string, string>,
  offset: number,
  pageSize: number = PAGE_SIZE
): Promise<{ total: number; metadata: PlexMetadata[] }> {
  const url = new URL(`${baseUrl}/library/sections/${key}/all`)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  url.searchParams.set("X-Plex-Container-Start", String(offset))
  url.searchParams.set("X-Plex-Container-Size", String(pageSize))

  const res = await fetch(url.toString(), {
    headers: { "X-Plex-Token": token, Accept: "application/json" },
    signal: AbortSignal.timeout(30000),
  })
  if (!res.ok) throw new Error(`Plex returned HTTP ${res.status} for library ${key}`)

  const data = (await res.json()) as PlexAllResponse
  return { total: data.MediaContainer.totalSize, metadata: data.MediaContainer.Metadata ?? [] }
}
```

**4d — Replace `fetchPagedItems` with the updated version:**

```typescript
/**
 * Fetches one page from a Plex library section.
 * Includes `includeGuids=1` so callers can extract tmdb:// GUIDs.
 *
 * Uses type=1 for movies (items have Media.Part.file, dirName = parent folder).
 * Uses type=4 for TV (episode items have Media.Part.file, dirName = grandparent = show folder).
 * Deduplication is the caller's responsibility.
 */
export async function fetchPagedItems(
  baseUrl: string,
  token: string,
  libraryKey: string,
  offset: number,
  pageSize: number,
  folderType: "movie" | "tv"
): Promise<{ items: Array<{ dirName: string; guids: string[] }>; total: number }> {
  const { total, metadata } = await fetchPlexPage(
    baseUrl, token, libraryKey,
    { type: folderType === "movie" ? "1" : "4", includeGuids: "1" },
    offset,
    pageSize
  )

  const items = metadata.flatMap((item) => {
    const file = item.Media?.[0]?.Part?.[0]?.file
    if (!file) return []
    const dirName = dirNameFromFile(file, folderType)
    const guids = (item.Guid ?? []).map((g) => g.id)
    return [{ dirName, guids }]
  })

  return { items, total }
}
```

**4e — Refactor `fetchRecentlyAdded` to use `dirNameFromFile` (DRY, no behaviour change):**

Inside the `for (const item of metadata)` loop, replace:
```typescript
      // Movies: parent folder. TV episodes: grandparent folder = show folder.
      const dirName = folderType === "movie"
        ? basename(dirname(file))
        : basename(dirname(dirname(file)))
```
With:
```typescript
      const dirName = dirNameFromFile(file, folderType)
```

**4f — Refactor `fetchPlexCollections` to use `fetchPlexPage` (DRY, no behaviour change):**

`fetchPlexCollections` also calls `/library/sections/${libraryKey}/all` (with `type=18`) and has the same 12-line URL/fetch/error-check/JSON/MediaContainer boilerplate. Replace its inner while-loop body to use `fetchPlexPage`.

Replace the function body (keeping the signature and the results array untouched):
```typescript
  while (true) {
    const url = new URL(`${baseUrl}/library/sections/${libraryKey}/all`)
    url.searchParams.set("type", "18")
    url.searchParams.set("X-Plex-Container-Start", String(offset))
    url.searchParams.set("X-Plex-Container-Size", String(PAGE_SIZE))

    const res = await fetch(url.toString(), {
      headers: { "X-Plex-Token": token, Accept: "application/json" },
      signal: AbortSignal.timeout(30000),
    })

    if (!res.ok) {
      throw new Error(`Plex returned HTTP ${res.status} for library ${libraryKey} collections`)
    }

    const data = (await res.json()) as PlexAllResponse
    const metadata = data.MediaContainer.Metadata ?? []
```
With:
```typescript
  while (true) {
    const { metadata } = await fetchPlexPage(baseUrl, token, libraryKey, { type: "18" }, offset)
```

> Note: `fetchPlexCollectionMembers` uses `/library/metadata/${ratingKey}/children` — a different endpoint — so it cannot use `fetchPlexPage` and its inline fetch is intentional. `fetchRecentlyAdded` uses a raw string URL append for the `addedAt>>=` filter which `URLSearchParams` would percent-encode; its inline fetch is also intentional.

**4g — Replace `fetchPlexTmdbMap` with the updated version:**

```typescript
/**
 * Builds a `dirName → tmdbId` map for the given Plex library keys.
 *
 * Movie mode: paginates type=1 items via fetchPagedItems (unchanged).
 * TV mode (two-pass):
 *   Pass 1 — type=2 show items: builds ratingKey → tmdbId intermediate map.
 *   Pass 2 — type=4 episode items sorted by grandparentRatingKey: takes one episode
 *   per show, extracts show folder name from the file path. Exits early once all
 *   shows from pass 1 are accounted for (including shows with no tmdb GUID).
 *
 * Returns an empty map immediately if baseUrl, token, or libraryKeys are absent.
 * Network errors propagate to the caller.
 */
export async function fetchPlexTmdbMap(
  baseUrl: string,
  token: string,
  libraryKeys: string[],
  folderType: "movie" | "tv"
): Promise<Record<string, number>> {
  if (!baseUrl || !token || libraryKeys.length === 0) return {}

  const map: Record<string, number> = {}

  for (const key of libraryKeys) {
    if (folderType === "movie") {
      // Movie mode: unchanged — fetchPagedItems handles type=1 and file path extraction
      let offset = 0
      let total = Infinity
      while (offset < total) {
        const { items, total: t } = await fetchPagedItems(baseUrl, token, key, offset, PAGE_SIZE, "movie")
        total = t
        for (const { dirName, guids } of items) {
          const tmdbId = parseTmdbGuid(guids)
          if (tmdbId !== null) map[dirName] = tmdbId
        }
        offset += items.length
        if (items.length === 0) break
      }
    } else {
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

      if (pendingRatingKeys.size === 0) continue

      // Pass 2 — fetch episode items (type=4) sorted by grandparentRatingKey
      // One episode per show is sufficient; exit early once all shows are covered.
      {
        let offset = 0
        let total = Infinity
        while (offset < total && pendingRatingKeys.size > 0) {
          const { total: t, metadata } = await fetchPlexPage(
            baseUrl, token, key,
            { type: "4", sort: "grandparentRatingKey:asc" },
            offset
          )
          total = t

          for (const item of metadata) {
            const gpKey = item.grandparentRatingKey
            if (!gpKey || !pendingRatingKeys.has(gpKey)) continue
            const file = item.Media?.[0]?.Part?.[0]?.file
            if (file) {
              const dirName = dirNameFromFile(file, "tv")
              const tmdbId = ratingKeyMap.get(gpKey)
              if (tmdbId !== undefined) map[dirName] = tmdbId
            }
            // Drain regardless of whether a file or tmdbId was found
            pendingRatingKeys.delete(gpKey)
          }

          offset += metadata.length
          if (metadata.length === 0) break
        }
      }
    }
  }

  logger.info({ msg: "plex_tmdb_map_built", count: Object.keys(map).length })
  return map
}
```

- [ ] **Step 5: Run the tests**

```bash
docker exec posterama-dev npx vitest run lib/__tests__/plex.test.ts 2>&1 | tail -20
```

Expected: All tests PASS.

- [ ] **Step 6: Commit**

```bash
cd /mnt/user/projects/git/posterama && git add lib/plex.ts lib/__tests__/plex.test.ts
git commit -m "feat: add fetchPlexPage helper, folderType to fetchPagedItems, two-pass TV support in fetchPlexTmdbMap"
```

---

### Task 2: Update callers and verify full test suite

**Skills:** none

**Files:**
- Modify: `app/api/asset-folders/[id]/create-from-plex/route.ts`
- Modify: `lib/sync.ts`

- [ ] **Step 1: Update `create-from-plex` route**

In `app/api/asset-folders/[id]/create-from-plex/route.ts`, replace:
```typescript
        const { items, total: t } = await fetchPagedItems(baseUrl, settings.plexToken, key, offset, PAGE_SIZE)
```
With:
```typescript
        const { items, total: t } = await fetchPagedItems(baseUrl, settings.plexToken, key, offset, PAGE_SIZE, folder.type)
```

- [ ] **Step 2: Update `syncFolder` in `lib/sync.ts`**

Replace:
```typescript
      plexMap = await fetchPlexTmdbMap(
        settings.plexUrl.replace(/\/+$/, ""),
        settings.plexToken,
        libraryKeys
      )
```
With:
```typescript
      plexMap = await fetchPlexTmdbMap(
        settings.plexUrl.replace(/\/+$/, ""),
        settings.plexToken,
        libraryKeys,
        folder.type
      )
```

- [ ] **Step 3: Typecheck**

```bash
docker exec posterama-dev npm run typecheck 2>&1 | tail -10
```

Expected: No errors.

- [ ] **Step 4: Run full test suite**

```bash
docker exec posterama-dev npx vitest run 2>&1 | tail -10
```

Expected: All tests PASS.

- [ ] **Step 5: Commit**

```bash
cd /mnt/user/projects/git/posterama && git add app/api/asset-folders/[id]/create-from-plex/route.ts lib/sync.ts
git commit -m "fix: pass folder.type to fetchPagedItems and fetchPlexTmdbMap callers"
```

