# Spec: TMDB Cache TTL Increase + Per-Card Cache Bypass

**Date:** 2026-04-24  
**Status:** Approved

---

## Problem

1. TMDB cache TTLs (6h search, 24h details) are too short, causing excessive cache misses and redundant TMDB API calls over time.
2. The per-card "Refresh Data" action and the poster info dialog auto-refresh both go through `cacheGet`, so a user explicitly refreshing a card (e.g. after a new TV season is released) still gets stale data until the TTL expires.

---

## Goals

- Increase TTL values to reduce TMDB API traffic.
- Allow explicit per-card refresh to bypass the cache and fetch live data.
- Keep normalize task using cached data (may run for many titles at once).

---

## Out of Scope

- Cache stampede / in-flight deduplication.
- Per-item cache invalidation UI.

---

## Design

### 1. TTL Constants — `lib/tmdb.ts`

| Constant | Before | After |
|----------|--------|-------|
| `TTL_SHORT` (search results) | 6h | 24h |
| `TTL_LONG` (details / ID lookups) | 24h | 7 days |

### 2. Cache Registry Label — `lib/cache.ts`

Update `CACHE_REGISTRY.tmdb.ttl` from `"Search 6h · Details & Find 24h"` to `"Search 24h · Details & Find 7d"` to keep the UI accurate.

### 3. `cacheGet` Bypass Flag — `lib/cache.ts`

Add an optional `bypassCache?: boolean` parameter to `cacheGet`.

- When `false` (default): existing behaviour — DB lookup, return row if not expired, count hit/miss.
- When `true`: skip DB read entirely, count a miss, return `null`. The caller then fetches live and calls `cacheSet`, overwriting the entry with a fresh TTL.

### 4. `tmdbFetch` — `lib/tmdb.ts`

Add `bypassCache?: boolean` parameter (default `false`). Pass it through to `cacheGet`.

### 5. TMDB Export Functions — `lib/tmdb.ts`

All public functions that call `tmdbFetch` gain an optional `bypassCache?: boolean` parameter (default `false`), forwarded to `tmdbFetch`:

- `getMovieDetails`
- `getTvDetails`
- `getCollectionDetails`
- `findByImdbId`
- `searchMovies`
- `searchTv`
- `searchCollections`

### 6. `refreshCardData` — `lib/media-refresh.ts`

Add optional `bypassCache?: boolean` parameter (default `false`). Forward it to all TMDB function calls inside the function body:

- `getMovieDetails(..., bypassCache)`
- `getTvDetails(..., bypassCache)`
- `getCollectionDetails(..., bypassCache)`

### 7. Call Sites

| Caller | `bypassCache` |
|--------|---------------|
| `POST /api/asset-folders/[id]/posters/[title]/refresh` route | `true` |
| `lib/normalize.ts` | unchanged (defaults to `false`) |

---

## Testing

### Existing tests
No changes needed — default behaviour is unchanged, so existing tests continue to pass.

### New test in `lib/__tests__/media-refresh.test.ts`
- `refreshCardData` called with `bypassCache: true` forwards `bypassCache: true` to the TMDB detail functions.

---

## Files Changed

| File | Change |
|------|--------|
| `lib/tmdb.ts` | Update TTL constants; add `bypassCache` param to `tmdbFetch` and all export functions |
| `lib/cache.ts` | Add `bypassCache` param to `cacheGet`; update registry label |
| `lib/media-refresh.ts` | Add `bypassCache` param to `refreshCardData`; forward to TMDB calls |
| `app/api/asset-folders/[id]/posters/[title]/refresh/route.ts` | Pass `bypassCache: true` |
| `lib/__tests__/media-refresh.test.ts` | Add bypass test case |
