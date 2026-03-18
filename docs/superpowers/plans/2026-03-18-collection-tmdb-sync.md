# Collection TMDB Enrichment in Quick/Full Sync — Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract a shared `findBestCollectionMatch` helper into `lib/tmdb.ts` and use it to enrich known Plex collection directories with `tmdbId`+`tmdbPosterPath` during quick/full sync.

**Architecture:** Move `cleanTitle`+`tryTmdbEnrich` logic from `lib/plex-collection-sync.ts` into a new exported `findBestCollectionMatch` in `lib/tmdb.ts`. In `lib/sync.ts`'s strategy-`"none"` branch, look up the directory title in `plexCollections` and call `findBestCollectionMatch` when `tmdbId` is null (or always on `force`). The two enrichment paths (Plex collection sync and quick/full sync) are additive — each fills gaps the other leaves.

**Tech Stack:** TypeScript 5, better-sqlite3 (synchronous), drizzle-orm, vitest

---

## File Map

| File | Change |
|------|--------|
| `lib/tmdb.ts` | Add private `cleanTitle`, add exported `findBestCollectionMatch` |
| `lib/tmdb.test.ts` | New — unit tests for `findBestCollectionMatch` |
| `lib/plex-collection-sync.ts` | Remove `cleanTitle` + `tryTmdbEnrich`, import `findBestCollectionMatch` |
| `lib/sync.ts` | Add `plexCollections` to schema import, add `findBestCollectionMatch` to tmdb import, build `collectionMap`, enrich in strategy-`"none"` branch |

---

### Task 1: Add `findBestCollectionMatch` to `lib/tmdb.ts`

**Skills:** `test-driven-development`

**Files:**
- Modify: `lib/tmdb.ts` (append after `searchCollections`)
- Create: `lib/tmdb.test.ts`

- [ ] **Step 1: Load skills**

Read the following skill in full before proceeding:
- `superpowers:test-driven-development`

- [ ] **Step 2: Write the failing test**

Create `lib/tmdb.test.ts`:

```ts
import { vi } from "vitest"

// vi.mock is automatically hoisted by vitest before imports, so this correctly
// intercepts the cache import inside lib/tmdb.ts. The factory returns null for
// every cacheGet call so each test hits the fetch path.
vi.mock("@/lib/cache", () => ({
  cacheGet: () => null,
  cacheSet: () => {},
}))

import { findBestCollectionMatch } from "@/lib/tmdb"

function mockFetch(results: { id: number; name: string; overview: string; poster_path: string | null }[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ results }),
    })
  )
}

describe("findBestCollectionMatch", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("returns tmdbId and posterPath when title matches exactly", async () => {
    mockFetch([{ id: 1, name: "Avengers Collection", overview: "", poster_path: "/abc.jpg" }])
    const result = await findBestCollectionMatch("Avengers Collection", "test-key")
    expect(result).toEqual({ tmdbId: 1, tmdbPosterPath: "/abc.jpg" })
  })

  it("matches after stripping punctuation and collapsing whitespace", async () => {
    mockFetch([{ id: 42, name: "The Dark Knight Collection", overview: "", poster_path: "/dk.jpg" }])
    // Query title has a colon; TMDB result title does not. cleanTitle normalises both.
    const result = await findBestCollectionMatch("The Dark Knight: Collection", "test-key")
    expect(result).toEqual({ tmdbId: 42, tmdbPosterPath: "/dk.jpg" })
  })

  it("returns null when no result title matches", async () => {
    mockFetch([{ id: 1, name: "Iron Man Collection", overview: "", poster_path: null }])
    const result = await findBestCollectionMatch("Avengers Collection", "test-key")
    expect(result).toBeNull()
  })

  it("returns null when TMDB returns an empty results array", async () => {
    mockFetch([])
    const result = await findBestCollectionMatch("Avengers Collection", "test-key")
    expect(result).toBeNull()
  })

  it("returns null and does not throw when fetch rejects", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network error")))
    const result = await findBestCollectionMatch("Avengers Collection", "test-key")
    expect(result).toBeNull()
  })
})
```

- [ ] **Step 3: Run test to verify it fails**

```bash
npm test lib/tmdb.test.ts
```

Expected: FAIL with "findBestCollectionMatch is not a function" or similar export error.

- [ ] **Step 4: Implement `findBestCollectionMatch` in `lib/tmdb.ts`**

Append after the `searchCollections` function (around line 177):

```ts
function cleanTitle(title: string): string {
  return title
    .replace(/[:\-–—!?'"",]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
}

export async function findBestCollectionMatch(
  title: string,
  apiKey: string
): Promise<{ tmdbId: number; tmdbPosterPath: string | null } | null> {
  try {
    const results = await searchCollections(title, apiKey)
    const cleaned = cleanTitle(title)
    const match = results.find((r) => cleanTitle(r.title) === cleaned) ?? null
    if (!match) return null
    return { tmdbId: match.tmdbId, tmdbPosterPath: match.posterPath }
  } catch {
    return null
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

```bash
npm test lib/tmdb.test.ts
```

Expected: All 5 tests PASS.

- [ ] **Step 6: Typecheck**

```bash
npm run typecheck
```

Expected: No errors.

- [ ] **Step 7: Commit**

```bash
git add lib/tmdb.ts lib/tmdb.test.ts
git commit -m "feat: add findBestCollectionMatch to lib/tmdb.ts"
```

---

### Task 2: Remove duplication from `lib/plex-collection-sync.ts`

**Skills:** none

**Files:**
- Modify: `lib/plex-collection-sync.ts`

- [ ] **Step 1: Delete `cleanTitle` and `tryTmdbEnrich`**

In `lib/plex-collection-sync.ts`, delete the `cleanTitle` function (lines 17–23) and the `tryTmdbEnrich` function (lines 25–41).

- [ ] **Step 2: Update imports**

Change the existing import of `searchCollections` from `@/lib/tmdb`:

```ts
// Before
import { searchCollections } from "@/lib/tmdb"

// After
import { findBestCollectionMatch } from "@/lib/tmdb"
```

- [ ] **Step 3: Update the call site**

In the `plexCollectionSync` function, the existing call is:
```ts
const enriched = await tryTmdbEnrich(title, apiKey)
```

Replace it with:
```ts
const enriched = await findBestCollectionMatch(title, apiKey)
```

Also remove the log lines that reference `tryTmdbEnrich` — they stay but update if they mention the old function name. (They currently log `msg: "plex_collection_tmdb_matched"` and `"plex_collection_tmdb_no_match"` — no change needed.)

- [ ] **Step 4: Typecheck**

```bash
npm run typecheck
```

Expected: No errors.

- [ ] **Step 5: Commit**

```bash
git add lib/plex-collection-sync.ts
git commit -m "refactor: use findBestCollectionMatch in plex-collection-sync"
```

---

### Task 3: Collection enrichment in `syncFolder`

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/sync.ts`

- [ ] **Step 1: Load skills**

Read the following skill in full before proceeding:
- `superpowers:drizzle-orm`

- [ ] **Step 2: Add imports**

In `lib/sync.ts`, update the two existing import lines:

**Schema import** (currently line 6) — add `plexCollections`:
```ts
import { assetFolders, mediaItems, posterMatches, parsePlexKeys, plexCollections } from "@/lib/schema"
```

**TMDB import** (currently lines 9–18) — add `findBestCollectionMatch`:
```ts
import {
  findBestCollectionMatch,
  findByImdbId,
  searchMovies,
  searchTv,
  getMovieDetails,
  getTvDetails,
  TmdbConfigError,
  type TmdbMovieDetails,
  type TmdbTvDetails,
} from "@/lib/tmdb"
```

- [ ] **Step 3: Build the collection map before the main loop**

In `syncFolder`, after the `plexMap` is built (after the `try/catch` block that ends around line 125) and before `let matched = 0`, add:

```ts
// Build collection lookup for strategy-"none" directories
const collectionRows = db
  .select({ id: plexCollections.id, title: plexCollections.title, tmdbId: plexCollections.tmdbId })
  .from(plexCollections)
  .where(eq(plexCollections.folderId, folderId))
  .all()
const collectionMap = new Map(collectionRows.map((r) => [r.title, { id: r.id, tmdbId: r.tmdbId }]))
```

- [ ] **Step 4: Replace the strategy-"none" branch**

Find the current strategy-`"none"` (else) branch in `syncFolder` (lines 168–173):

```ts
// Priority 5: skip
else {
  skipped++
  onProgress?.(1)
  continue
}
```

Replace it with:

```ts
// Priority 5: collection enrichment or skip
else {
  const col = collectionMap.get(title)
  if (col && (force || col.tmdbId === null)) {
    const enriched = await findBestCollectionMatch(title, apiKey)
    if (enriched) {
      db.update(plexCollections)
        .set({ tmdbId: enriched.tmdbId, tmdbPosterPath: enriched.tmdbPosterPath, matchedAt: Date.now() })
        .where(eq(plexCollections.id, col.id))
        .run()
      matched++
      logger.info({ msg: "collection_tmdb_enriched", folderId, title, tmdbId: enriched.tmdbId })
    } else {
      skipped++
    }
  } else {
    skipped++
  }
  onProgress?.(1)
  continue
}
```

Note: `db.update(...).run()` is synchronous (better-sqlite3) — no `await`.

- [ ] **Step 5: Typecheck**

```bash
npm run typecheck
```

Expected: No errors.

- [ ] **Step 6: Lint**

```bash
npm run lint
```

Expected: No errors.

- [ ] **Step 7: Run tests**

```bash
npm test
```

Expected: All tests pass.

- [ ] **Step 8: Commit**

```bash
git add lib/sync.ts
git commit -m "feat: enrich plex collection directories with TMDB data during quick/full sync"
```
