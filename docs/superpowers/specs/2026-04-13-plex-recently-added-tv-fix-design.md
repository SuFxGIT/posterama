# Spec: Fix `fetchRecentlyAdded` TV mode

**Date:** 2026-04-13
**Status:** Approved

---

## Problem

`fetchRecentlyAdded` in `lib/plex.ts` uses `type=2` (shows) for TV library queries. Show items in the Plex API carry no `Media.Part.file` field — only leaf items (episodes, type=4) do. As a result, every TV item is silently skipped and `plex-recently-added-sync` never creates or matches any TV show.

A secondary issue: episode-level `Guid` entries contain episode TMDB IDs, not show TMDB IDs. Passing an episode TMDB ID to `getTvDetails` in `plex-watcher.ts` would return the wrong result or fail. The correct show TMDB ID must be resolved via the show item's `grandparentRatingKey`.

---

## Constraints

- `plex-watcher.ts` must not change — its consumption of `{ dirName, guids }[]` and its `parseTmdbGuid` / `getTvDetails` call chain must continue to work.
- The Plex `addedAt>>=` filter operator cannot be URL-encoded (would become `%3E%3E%3D`) — the raw URL construction pattern must be preserved where this filter is applied.
- Existing movie path in `fetchRecentlyAdded` is correct and unchanged.
- Existing `fetchPlexTmdbMap` TV mode is functionally correct and its Pass 2 early-exit optimisation must be preserved.

---

## Design

### Shared helper: `buildShowRatingKeyMap` (private)

```ts
async function buildShowRatingKeyMap(
  baseUrl: string,
  token: string,
  libraryKey: string
): Promise<Map<string, number>>
```

- Paginates `/library/sections/{libraryKey}/all` with `type=2&includeGuids=1`.
- **No `addedAt` filter** — must fetch all shows regardless of when they were added, since an old show may have a recently-added episode.
- Returns `Map<ratingKey, tmdbId>` (entries without a `tmdb://` GUID are omitted from the map but the ratingKey is still usable as a presence signal via `map.has()`).
- Uses the existing `fetchPlexPage` helper for pagination.

### `fetchRecentlyAdded` TV mode (rewrite)

Movie path is unchanged.

TV path becomes a two-pass approach:

**Pass 1** — call `buildShowRatingKeyMap(baseUrl, token, libraryKey)`.

**Pass 2** — paginate episode items with `type=4`, `addedAt>>=sinceSeconds`, `sort=addedAt:desc`, `includeGuids=1`. Uses the existing raw URL construction (same as current movie path) to avoid percent-encoding `>>=`.

For each episode item:
1. Extract `file` from `Media[0].Part[0].file` — skip if absent.
2. Compute `dirName = dirNameFromFile(file, "tv")` (walks two levels up: episode → season → show folder).
3. Look up `tmdbId` via `item.grandparentRatingKey` in the Pass 1 map.
4. Build `guids`:
   - If map has entry: `["tmdb://{tmdbId}"]` — provides a correct show-level TMDB GUID to `plex-watcher.ts`.
   - If map has no entry (show has no TMDB GUID in Plex): fall back to the episode-level `(item.Guid ?? []).map(g => g.id)` — `parseTmdbGuid` will return null and `plex-watcher.ts` will skip gracefully.
5. Collect `{ dirName, guids }`.

After Pass 2, deduplicate by `dirName` using a `Set` (same as current). Because episodes are fetched `addedAt:desc`, the first occurrence of each show is from its most recently added episode.

### `fetchPlexTmdbMap` TV Pass 1 (refactor)

Replace the inline pagination loop in Pass 1 with:

```ts
const ratingKeyMap = await buildShowRatingKeyMap(baseUrl, token, key)
const pendingRatingKeys = new Set(ratingKeyMap.keys())
```

Pass 2 is unchanged.

---

## Data flow

```
fetchRecentlyAdded (tv)
  │
  ├─ Pass 1: buildShowRatingKeyMap
  │     └─ type=2, includeGuids=1, NO addedAt filter
  │     └─ returns Map<ratingKey → tmdbId>
  │
  └─ Pass 2: paginate episodes
        └─ type=4, addedAt>>=sinceSeconds, sort=addedAt:desc
        └─ per episode: dirNameFromFile + ratingKeyMap lookup
        └─ deduplicate by dirName → return [{dirName, guids}]
```

---

## Error handling

No new error surface. `buildShowRatingKeyMap` propagates network errors to callers (same as existing `fetchPlexPage` usage). Items with no file path or no ratingKey map entry are silently skipped — same pattern as current code.

---

## Tests

New tests in `lib/__tests__/plex.test.ts` under a new `describe("fetchRecentlyAdded")` block:

| Test | What it verifies |
|------|-----------------|
| TV two-pass: Pass 1 uses type=2 (no addedAt), Pass 2 uses type=4 (with addedAt) | Core fix |
| TV: returns correct dirName (grandparent folder) and show-level TMDB GUID | Output correctness |
| TV: deduplicates multiple episodes from the same show | Dedup logic |
| TV: episode with no matching show in ratingKey map falls back to episode-level guids | Graceful fallback |
| Movie: addedAt filter applied, type=1, flat single-pass | Movie path unchanged |

All use the existing `makeSequentialFetchMock` / `makeFetchMock` helpers.

---

## Files changed

| File | Change |
|------|--------|
| `lib/plex.ts` | Add `buildShowRatingKeyMap`; rewrite `fetchRecentlyAdded` TV mode; refactor `fetchPlexTmdbMap` Pass 1 |
| `lib/__tests__/plex.test.ts` | Add `fetchRecentlyAdded` test suite |
| `docs/reminders/plex-recently-added-tv-bug.md` | Already updated with `addedAt` note |

No changes to `lib/plex-watcher.ts`, `lib/sync.ts`, schema, or routes.
