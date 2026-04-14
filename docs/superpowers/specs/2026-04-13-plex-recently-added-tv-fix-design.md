# Spec: Fix `fetchRecentlyAdded` TV mode

**Date:** 2026-04-13
**Status:** ✅ Implemented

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

**Pass 2** — paginate episode items using the same raw URL while-loop structure as the current movie path (the existing `while(true)` with `metadata.length < PAGE_SIZE` break), to preserve the `>>=` operator. Query params: `type=4`, `sort=addedAt:desc`, `includeGuids=1`, `X-Plex-Container-Start`, `X-Plex-Container-Size`, plus the raw `&addedAt>>=${sinceSeconds}` suffix appended after URLSearchParams.

For each episode item:
1. Extract `file` from `Media?.[0]?.Part?.[0]?.file` — skip if absent.
2. Compute `dirName = dirNameFromFile(file, "tv")`. This is an **existing private helper** in `lib/plex.ts` — for TV it returns `basename(dirname(dirname(file)))`, walking two levels up from episode file to show folder (e.g. `"/TV/Breaking Bad (2008)/S1/E01.mkv"` → `"Breaking Bad (2008)"`).
3. Resolve show-level TMDB GUID: if `item.grandparentRatingKey` and `ratingKeyMap.get(item.grandparentRatingKey)` both exist, produce `guids = [\`tmdb://${tmdbId}\`]` (a correctly formatted TMDB GUID URI string). Otherwise produce `guids = []` — `parseTmdbGuid([])` returns null and `plex-watcher.ts` skips the item gracefully. **Do not fall back to episode-level GUIDs** — episode TMDB IDs are distinct from show TMDB IDs and would cause `getTvDetails` to return wrong data.
4. Collect `{ dirName, guids }`.

After Pass 2, deduplicate by `dirName` using a `Set` (same as current). Because episodes are fetched `addedAt:desc`, the first occurrence of each show is from its most recently added episode.

### `fetchPlexTmdbMap` TV Pass 1 (refactor)

Replace the inline pagination loop in Pass 1 with:

```ts
const ratingKeyMap = await buildShowRatingKeyMap(baseUrl, token, key)
const pendingRatingKeys = new Set(ratingKeyMap.keys())
```

`buildShowRatingKeyMap` returns only entries where a `tmdb://` GUID was present, so `pendingRatingKeys` is seeded with TMDB-matched shows only. The existing code seeded it with **all** shows (including those without a TMDB GUID). Pass 2 code is literally unchanged. Its key loop body is:

```ts
for (const item of metadata) {
  const gpKey = item.grandparentRatingKey
  if (!gpKey || !pendingRatingKeys.has(gpKey)) continue
  const file = item.Media?.[0]?.Part?.[0]?.file
  if (file) {
    const dirName = dirNameFromFile(file, "tv")
    const tmdbId = ratingKeyMap.get(gpKey)
    if (tmdbId !== undefined) map[dirName] = tmdbId
  }
  pendingRatingKeys.delete(gpKey)   // drain regardless of file/tmdbId presence
}
if (pendingRatingKeys.size === 0) break  // early-exit condition
```

The drain (`pendingRatingKeys.delete`) runs for every `gpKey` that was in the set, including TMDB-less shows under the old seeding. Since those shows are now never seeded, Pass 2's loop sees fewer items to drain but still exits once all TMDB shows are resolved — producing identical output.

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
| TV two-pass: Pass 1 uses type=2 (no addedAt), Pass 2 uses type=4 (with addedAt `>>=` suffix) | Core fix |
| TV: returns correct `dirName` (grandparent folder) and show-level TMDB GUID string (`tmdb://N`) | Output correctness |
| TV: deduplicates multiple episodes from the same show | Dedup logic |
| TV: episode whose `grandparentRatingKey` is absent from the map emits `guids = []` | Graceful fallback, no episode GUID leak |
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
