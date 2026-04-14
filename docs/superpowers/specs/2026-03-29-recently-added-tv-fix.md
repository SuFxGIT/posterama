# Recently Added TV Fix — Design Spec

**Date:** 2026-03-29
**Status:** ✅ Implemented

## Goal

Fix `fetchRecentlyAdded` in `lib/plex.ts` so that the `plex-recently-added-sync` task (`lib/plex-watcher.ts`) correctly creates and matches TV show folders. Currently it uses `type=2` (shows) which have no `Media.Part.file`, so every TV item is silently skipped and zero folders are ever created for TV libraries.

---

## Problem

`fetchRecentlyAdded` sets `plexType = 2` for TV. Show items (`type=2`) have no `Media.Part.file` — the inner loop finds no file, pushes nothing to `results`, and returns empty. `plex-watcher.ts` receives zero items and never creates or matches any TV show.

The correct items for file-path extraction are episodes (`type=4`), which carry `Media.Part.file` and `grandparentRatingKey`. However, episode items carry **episode-level** TMDB GUIDs, not the show's TMDB ID. The show-level GUID must be retrieved separately via `type=2`.

---

## Design

### Two-pass TV branch in `fetchRecentlyAdded`

The movie branch is unchanged. The TV branch is replaced with two passes:

**Pass 1 — show GUIDs (no time filter):**

Paginate `type=2&includeGuids=1` across all pages of the library section (no `addedAt>>=` filter — the show itself may be old, only its episode is new). For each show item, store `ratingKey → guids[]` in an intermediate `Map<string, string[]>`. Uses `fetchPlexPage`.

> **Performance note:** Pass 1 always scans the full show library regardless of how many new episodes were added. On a large TV library this adds latency on every watcher run. There is no reliable narrower alternative: Plex show items (`type=2`) do not update their own `addedAt` when new episodes are added, so a time filter on pass 1 would miss the GUIDs of any show whose first episode was added before `sinceSeconds`.

**Pass 2 — recently-added episodes (time-filtered):**

Raw URL string-append approach retained: `type=4&sort=addedAt:desc&addedAt>>=${sinceSeconds}`. This mirrors today's approach for the movie branch — `URLSearchParams` would percent-encode `>>=` as `%3E%3E%3D`, breaking the Plex filter. `includeGuids=1` is **not** set on pass 2 — episode-level GUIDs are not used (GUIDs come from the pass 1 map). Paginate until exhausted (no early-exit needed; the time filter keeps the result set small).

For each episode item:
- Extract `file = item.Media?.[0]?.Part?.[0]?.file`. If absent, skip.
- `dirName = dirNameFromFile(file, "tv")` — grandparent folder = show folder.
- `guids = showGuidMap.get(item.grandparentRatingKey) ?? []` — show-level GUIDs from pass 1. If `grandparentRatingKey` is absent or not found in the map, use `[]` (watcher already handles `guids: []` gracefully — creates dir, skips TMDB match).
- Push `{ dirName, guids }` to results.

**Deduplication:** unchanged — the existing `Set` filter on `dirName` (first occurrence = most-recently-added episode per show, since `addedAt:desc`) remains correct.

### Return type: unchanged

`fetchRecentlyAdded` still returns `Array<{ dirName: string; guids: string[] }>`. No changes to `plex-watcher.ts`.

### `fetchRecentlyAdded` signature: unchanged

No new parameters. Movie branch behaviour: identical to today.

---

## Behaviour table

| Scenario | Result |
|----------|--------|
| Movie folder | Unchanged — `type=1` raw URL, `basename(dirname(file))` |
| TV folder, episode added to existing show | Pass 1 gets show's GUID; pass 2 gets episode's file path → correct `dirName` + show-level `guids` |
| TV folder, brand-new show and episode | Same as above — show's `addedAt` may be recent but the filter is on episode `addedAt`; works either way |
| TV folder, old show with new episode | Pass 1 fetches all shows (no time filter) → show GUID found; pass 2 picks up the new episode |
| Episode has no `Media.Part.file` | Skipped |
| Show has no `tmdb://` GUID in Plex (pass-1 map has empty array) | `guids: []` returned; watcher creates the directory but skips TMDB match (existing behaviour) |
| Episode has no `grandparentRatingKey` (type=4 item is malformed) | `guids: []` returned via `?? []` fallback; directory still created via `dirName` from the file path |
| Multiple episodes from same show in window | Dedup by `dirName` retains first (most recent); both carry same show-level GUIDs so result is identical either way |

---

## File map

| File | Change |
|------|--------|
| `lib/plex.ts` | Replace TV branch of `fetchRecentlyAdded` with two-pass: pass 1 builds `ratingKey → guids[]` map via `fetchPlexPage(type=2)`; pass 2 walks time-filtered `type=4` episodes via raw URL string-append, resolving GUIDs from the map |
| `lib/__tests__/plex.test.ts` | Add `fetchRecentlyAdded` test suite: movie unchanged, TV pass 1 uses `type=2` without time filter, TV pass 2 uses `type=4` with `addedAt>>=`, TV returns show-level GUIDs, TV deduplicates by show folder, TV `grandparentRatingKey` absent → `guids: []`, TV `grandparentRatingKey` present but show not in pass-1 map → `guids: []` |

No other files change.

---

## Invariants

- Movie branch of `fetchRecentlyAdded` is not modified.
- `fetchRecentlyAdded` return type and signature are unchanged.
- `plex-watcher.ts` is not modified.
- Pass 1 has no `addedAt>>=` filter — show-level GUIDs must be available regardless of when the show was first added. Pass 1 always scans the full show library; this is intentional (see performance note above).
- Pass 2 retains the raw URL string-append for `addedAt>>=` to avoid percent-encoding breaking the Plex filter. Pass 2 does **not** set `includeGuids=1` — episode-level GUIDs are not used.
- `dirNameFromFile(file, "tv")` is used for pass 2 — consistent with `fetchPagedItems` and `fetchPlexTmdbMap`.
- `fetchPlexPage` is used for pass 1 — consistent with `fetchPlexTmdbMap` TV pass 1.
- Shows not found in the pass-1 map (e.g. `grandparentRatingKey` absent) receive `guids: []`, not an error.
