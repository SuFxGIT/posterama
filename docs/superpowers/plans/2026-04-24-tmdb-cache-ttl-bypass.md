# TMDB Cache TTL Increase + Per-Card Cache Bypass Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Increase TMDB cache TTLs (6h→24h, 24h→7d) and add a `bypassCache` flag so the per-card "Refresh Data" action always fetches live from TMDB regardless of cache state.

**Architecture:** Add an optional `bypassCache` boolean param to `tmdbFetch` and the three detail functions it feeds. Thread it through `refreshCardData`. The `POST /refresh` route passes `true`; all other callers keep the default `false`. No changes to `cacheGet` — the bypass is a TMDB-level concern.

**Tech Stack:** TypeScript, better-sqlite3/drizzle-orm (cache layer), Vitest

**Spec:** `docs/superpowers/specs/2026-04-24-tmdb-cache-ttl-bypass.md`

---

### Task 1: Increase TTL constants and update registry label

**Skills:** none

**Files:**
- Modify: `lib/tmdb.ts:9-10`
- Modify: `lib/cache.ts:9`

- [ ] **Step 1: Update TTL constants in `lib/tmdb.ts`**

Replace:
```ts
const TTL_SHORT  = 6 * 60 * 60 * 1000    // 6 h — search results
const TTL_LONG   = 24 * 60 * 60 * 1000   // 24 h — ID lookups & details
```
With:
```ts
const TTL_SHORT  = 24 * 60 * 60 * 1000        // 24 h — search results
const TTL_LONG   = 7 * 24 * 60 * 60 * 1000   // 7 d  — ID lookups & details
```

- [ ] **Step 2: Update registry label in `lib/cache.ts`**

Replace:
```ts
  tmdb: { label: "TMDB API", ttl: "Search 6h · Details & Find 24h" },
```
With:
```ts
  tmdb: { label: "TMDB API", ttl: "Search 24h · Details & Find 7d" },
```

- [ ] **Step 3: Run typecheck to confirm no type errors**

```bash
npm run typecheck
```
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add lib/tmdb.ts lib/cache.ts
git commit -m "feat: increase TMDB cache TTLs to 24h (search) and 7d (details)"
```

---

### Task 2: Write failing tests for `bypassCache` forwarding in `refreshCardData`

**Skills:** none

**Files:**
- Modify: `lib/__tests__/media-refresh.test.ts`

- [ ] **Step 1: Add the three failing tests**

Add inside the existing `describe("refreshCardData", ...)` block (after the existing movie/TV tests):

```ts
it("bypassCache: true forwards bypassCache to getMovieDetails", async () => {
  vi.mocked(readdirSync).mockReturnValue(["poster.jpg"] as unknown as ReturnType<typeof readdirSync>)
  const match = { tmdbId: 603, mediaType: "movie", folderId: "f1", title: DECODED }
  mockSelect(undefined) // collection lookup → not a collection
  mockSelect(match)
  const movieDetails = { tmdbId: 603, mediaType: "movie", title: "The Matrix", genres: "[]", seasons: null }
  vi.mocked(getMovieDetails).mockResolvedValue(movieDetails as Awaited<ReturnType<typeof getMovieDetails>>)
  mockTransaction()

  await refreshCardData("f1", RAW_TITLE, true)

  expect(getMovieDetails).toHaveBeenCalledWith(603, "key123", true)
})

it("bypassCache: true forwards bypassCache to getTvDetails", async () => {
  vi.mocked(readdirSync).mockReturnValue(["poster.jpg", "Season1.jpg"] as unknown as ReturnType<typeof readdirSync>)
  const match = { tmdbId: 1396, mediaType: "tv", folderId: "f1", title: DECODED }
  mockSelect(undefined) // collection lookup → not a collection
  mockSelect(match)
  const tvDetails = { tmdbId: 1396, mediaType: "tv", title: "Breaking Bad", genres: "[]", seasons: "[]" }
  vi.mocked(getTvDetails).mockResolvedValue(tvDetails as Awaited<ReturnType<typeof getTvDetails>>)

  await refreshCardData("f1", RAW_TITLE, true)

  expect(getTvDetails).toHaveBeenCalledWith(1396, "key123", true)
})
```

Add inside the existing `describe("refreshCardData — collection branch", ...)` block:

```ts
it("bypassCache: true forwards bypassCache to getCollectionDetails", async () => {
  mockSelect(COLLECTION_ROW)
  vi.mocked(getCollectionDetails).mockResolvedValue({ tmdbPosterPath: "/new.jpg" })
  mockUpdate()

  await refreshCardData("f1", RAW_TITLE, true)

  expect(getCollectionDetails).toHaveBeenCalledWith(456, "key123", true)
})
```

- [ ] **Step 2: Run the new tests to confirm they fail**

```bash
npx vitest run lib/__tests__/media-refresh.test.ts 2>&1 | grep -E "PASS|FAIL|bypassCache"
```
Expected: all three new tests FAIL — `refreshCardData` doesn't accept a third argument yet.

- [ ] **Step 3: Confirm all existing tests still pass**

```bash
npx vitest run lib/__tests__/media-refresh.test.ts 2>&1 | tail -20
```
Expected: all pre-existing tests pass; only the three new tests fail.

- [ ] **Step 4: Commit the failing tests**

```bash
git add lib/__tests__/media-refresh.test.ts
git commit -m "test: add failing bypassCache forwarding tests for refreshCardData"
```

---

### Task 3: Add `bypassCache` to `tmdbFetch` and the three detail functions

**Skills:** none

**Files:**
- Modify: `lib/tmdb.ts`

- [ ] **Step 1: Add `bypassCache` param to `tmdbFetch`**

`tmdbFetch` currently starts:
```ts
async function tmdbFetch(
  path: string,
  params: Record<string, string>,
  apiKey: string,
  ttlMs: number = TTL_LONG
): Promise<unknown> {
  if (!apiKey) throw new TmdbConfigError()

  const cacheKey =
    path +
    "?" +
    Object.entries(params)
      .sort()
      .map(([k, v]) => `${k}=${v}`)
      .join("&")

  const cached = cacheGet(CACHE_NAME, cacheKey)
  if (cached !== null) {
    logger.debug({ msg: "tmdb_cache_hit", path })
    return cached
  }
```

Replace with:
```ts
async function tmdbFetch(
  path: string,
  params: Record<string, string>,
  apiKey: string,
  ttlMs: number = TTL_LONG,
  bypassCache = false
): Promise<unknown> {
  if (!apiKey) throw new TmdbConfigError()

  const cacheKey =
    path +
    "?" +
    Object.entries(params)
      .sort()
      .map(([k, v]) => `${k}=${v}`)
      .join("&")

  if (!bypassCache) {
    const cached = cacheGet(CACHE_NAME, cacheKey)
    if (cached !== null) {
      logger.debug({ msg: "tmdb_cache_hit", path })
      return cached
    }
  }
```

- [ ] **Step 2: Add `bypassCache` param to `getMovieDetails`**

Current signature:
```ts
export async function getMovieDetails(
  tmdbId: number,
  apiKey: string
): Promise<TmdbMovieDetails> {
  const data = await tmdbFetch(
    `/3/movie/${tmdbId}`,
    { append_to_response: "release_dates,external_ids" },
    apiKey
  )
```

Replace with:
```ts
export async function getMovieDetails(
  tmdbId: number,
  apiKey: string,
  bypassCache = false
): Promise<TmdbMovieDetails> {
  const data = await tmdbFetch(
    `/3/movie/${tmdbId}`,
    { append_to_response: "release_dates,external_ids" },
    apiKey,
    TTL_LONG,
    bypassCache
  )
```

- [ ] **Step 3: Add `bypassCache` param to `getTvDetails`**

Current signature:
```ts
export async function getTvDetails(
  tmdbId: number,
  apiKey: string
): Promise<TmdbTvDetails> {
  const data = await tmdbFetch(
    `/3/tv/${tmdbId}`,
    { append_to_response: "content_ratings,external_ids" },
    apiKey
  )
```

Replace with:
```ts
export async function getTvDetails(
  tmdbId: number,
  apiKey: string,
  bypassCache = false
): Promise<TmdbTvDetails> {
  const data = await tmdbFetch(
    `/3/tv/${tmdbId}`,
    { append_to_response: "content_ratings,external_ids" },
    apiKey,
    TTL_LONG,
    bypassCache
  )
```

- [ ] **Step 4: Add `bypassCache` param to `getCollectionDetails`**

Current signature:
```ts
export async function getCollectionDetails(
  tmdbId: number,
  apiKey: string
): Promise<{ tmdbPosterPath: string | null }> {
  const data = await tmdbFetch(`/3/collection/${tmdbId}`, {}, apiKey)
```

Replace with:
```ts
export async function getCollectionDetails(
  tmdbId: number,
  apiKey: string,
  bypassCache = false
): Promise<{ tmdbPosterPath: string | null }> {
  const data = await tmdbFetch(`/3/collection/${tmdbId}`, {}, apiKey, TTL_LONG, bypassCache)
```

- [ ] **Step 5: Run typecheck**

```bash
npm run typecheck
```
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add lib/tmdb.ts
git commit -m "feat: add bypassCache param to tmdbFetch and detail functions"
```

---

### Task 4: Add `bypassCache` to `refreshCardData` and thread it to TMDB calls

**Skills:** none

**Files:**
- Modify: `lib/media-refresh.ts`

- [ ] **Step 1: Add `bypassCache` param to `refreshCardData` signature**

Current:
```ts
export async function refreshCardData(folderId: string, rawTitle: string): Promise<void> {
```

Replace with:
```ts
export async function refreshCardData(folderId: string, rawTitle: string, bypassCache = false): Promise<void> {
```

- [ ] **Step 2: Forward `bypassCache` to `getMovieDetails` call**

Current:
```ts
      const movieDetails = await getMovieDetails(match.tmdbId, settings.tmdbApiKey)
```

Replace with:
```ts
      const movieDetails = await getMovieDetails(match.tmdbId, settings.tmdbApiKey, bypassCache)
```

- [ ] **Step 3: Forward `bypassCache` to `getTvDetails` call**

Current:
```ts
      const tvDetails = await getTvDetails(match.tmdbId, settings.tmdbApiKey)
```

Replace with:
```ts
      const tvDetails = await getTvDetails(match.tmdbId, settings.tmdbApiKey, bypassCache)
```

- [ ] **Step 4: Forward `bypassCache` to `getCollectionDetails` call**

Current:
```ts
      const details = await getCollectionDetails(collectionRow.tmdbId, settings.tmdbApiKey)
```

Replace with:
```ts
      const details = await getCollectionDetails(collectionRow.tmdbId, settings.tmdbApiKey, bypassCache)
```

- [ ] **Step 5: Run the three bypassCache tests to confirm they now pass**

```bash
npx vitest run lib/__tests__/media-refresh.test.ts 2>&1 | grep -E "PASS|FAIL|bypassCache"
```
Expected: all three bypassCache tests PASS.

- [ ] **Step 6: Run the full media-refresh test suite**

```bash
npx vitest run lib/__tests__/media-refresh.test.ts 2>&1 | tail -20
```
Expected: all tests pass.

- [ ] **Step 7: Run typecheck**

```bash
npm run typecheck
```
Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add lib/media-refresh.ts
git commit -m "feat: thread bypassCache through refreshCardData to TMDB calls"
```

---

### Task 5: Update the POST /refresh route to pass `bypassCache: true`

**Skills:** none

**Files:**
- Modify: `app/api/asset-folders/[id]/posters/[title]/refresh/route.ts`

- [ ] **Step 1: Pass `bypassCache: true` to `refreshCardData`**

Current:
```ts
    await refreshCardData(id, title)
```

Replace with:
```ts
    await refreshCardData(id, title, true)
```

- [ ] **Step 2: Run typecheck**

```bash
npm run typecheck
```
Expected: no errors.

- [ ] **Step 3: Run the full test suite**

```bash
npx vitest run 2>&1 | tail -20
```
Expected: all tests pass.

- [ ] **Step 4: Commit**

```bash
git add "app/api/asset-folders/[id]/posters/[title]/refresh/route.ts"
git commit -m "feat: refresh route bypasses TMDB cache for live data"
```
