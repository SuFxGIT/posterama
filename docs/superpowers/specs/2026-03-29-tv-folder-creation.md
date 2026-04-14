# TV Folder Creation from Plex — Design Spec

**Date:** 2026-03-29
**Status:** ✅ Implemented

## Goal

Fix `fetchPagedItems` in `lib/plex.ts` so that creating empty stub folders from a Plex TV library actually produces show-level folders (e.g. `Breaking Bad (2008)/`) instead of nothing. The same fix propagates to `fetchPlexTmdbMap`, which also calls `fetchPagedItems` and is used during sync to pre-populate TMDB IDs from Plex GUIDs.

---

## Problem

`fetchPagedItems` calls `/library/sections/{key}/all` without a `type` filter. For a movie library this works — movie items have `Media.Part.file` paths. For a TV library, the same endpoint returns show-level items which have no `Media.Part.file`, so `items` is always empty and zero folders are created.

`fetchRecentlyAdded` in the same file uses `type=2` (shows) for TV, which also lacks `Media.Part.file` — it is similarly affected but is out of scope for this spec. The correct Plex type for items that carry `Media.Part.file` is `type=4` (episodes). Using `basename(dirname(dirname(file)))` climbs from the episode file → season folder → show folder, which is the name needed on disk.

---

## Design

### 1. Add `folderType` parameter to `fetchPagedItems`

```ts
export async function fetchPagedItems(
  baseUrl: string,
  token: string,
  libraryKey: string,
  offset: number,
  pageSize: number,
  folderType: "movie" | "tv"
): Promise<{ items: Array<{ dirName: string; guids: string[] }>; total: number }>
```

The parameter is **required** — making it optional with a default would silently leave new TV callers misconfigured.

**For `folderType === "movie"`:**
- Add `type=1` to request — explicit intent, consistent with TV
- `dirName = basename(dirname(file))` — parent folder of the file

**For `folderType === "tv"`:**
- Add `type=4` to request (Plex type code for episode items, which carry file paths)
- `dirName = basename(dirname(dirname(file)))` — grandparent folder = show folder

Both branches use the same private helper `dirNameFromFile(file: string, folderType: "movie" | "tv"): string` to avoid duplicating the `dirname` ternary. `fetchRecentlyAdded` already contains an identical copy of this logic — it is updated to use the helper as a pure refactor (no behaviour change; its `type=2` TV bug remains out of scope).

The pagination loop and deduplication remain the caller's responsibility, as today:
- `create-from-plex` already deduplicates with `new Set(allNames)` after its loop
- `fetchPlexTmdbMap` deduplicates implicitly — the map is keyed by `dirName`, so duplicate show entries overwrite with the same tmdbId

`fetchPagedItems` stays single-page-scoped. Its `offset`/`pageSize` contract is unchanged.

### 2. Add `folderType` parameter to `fetchPlexTmdbMap`

```ts
export async function fetchPlexTmdbMap(
  baseUrl: string,
  token: string,
  libraryKeys: string[],
  folderType: "movie" | "tv"
): Promise<Record<string, number>>
```

**`fetchPlexTmdbMap` cannot reuse `fetchPagedItems` for TV.** Episode items (`type=4`) carry episode-level TMDB GUIDs, not the parent show's TMDB ID. Title+year construction is not used — it would break for users with non-standard folder naming.

Instead, `fetchPlexTmdbMap` uses two different strategies depending on `folderType`:

**Movie mode (unchanged):** calls `fetchPagedItems(folderType="movie")`. Movie items (`type=1`) have `Media.Part.file` and show-level TMDB GUIDs.

**TV mode (new, two-pass):**

*Pass 1 — show GUIDs:* Paginate `type=2&includeGuids=1`. For each show item, extract `ratingKey` and its `tmdb://` GUID into an intermediate `Map<ratingKey, tmdbId>`. Also track the full set of `ratingKey`s seen — this is the target set for pass 2.

*Pass 2 — episode file paths:* Paginate `type=4&sort=grandparentRatingKey:asc`. Maintain a `pendingRatingKeys` set initialised from all `ratingKey`s seen in pass 1 (including shows with no tmdb GUID). For each episode:
- If `grandparentRatingKey` is not in `pendingRatingKeys`, skip (already processed this show).
- Otherwise: `dirName = dirNameFromFile(file, "tv")`, look up `tmdbId = ratingKeyMap.get(grandparentRatingKey)`. If `tmdbId` is defined, write `map[dirName] = tmdbId`. Remove `grandparentRatingKey` from `pendingRatingKeys` regardless of whether a tmdbId was found (shows without GUIDs still count as covered).
- **Exit the pagination loop early** once `pendingRatingKeys` is empty.

Sorting by `grandparentRatingKey:asc` groups episodes by show, so each show's first episode appears contiguously — in practice all shows will be covered within the first one or two pages regardless of library size. Worst case is one full sweep of episodes, but the early-exit keeps it bounded.

The `PlexMetadata` type must be extended with `grandparentRatingKey?: string` to support this.

### 3. Update callers

| Caller | File | Change |
|--------|------|--------|
| `create-from-plex` route | `app/api/asset-folders/[id]/create-from-plex/route.ts` | Pass `folder.type` to `fetchPagedItems` |
| `syncFolder` | `lib/sync.ts` | Pass `folder.type` (already available on `AssetFolder`) to `fetchPlexTmdbMap` |

`fetchPagedItems` and the TV-mode inner loop of `fetchPlexTmdbMap` are separate code paths. `fetchPagedItems` is only used by `create-from-plex`.

### 4. Behaviour table

| Scenario | Result |
|----------|--------|
| Movie folder, `create-from-plex` called | Unchanged — `type=1`, `basename(dirname(file))` as before |
| TV folder, `create-from-plex` called | Episodes fetched with `type=4`; `basename(dirname(dirname(file)))` extracts show folder name per episode; existing `new Set(allNames)` deduplication produces one folder per show |
| TV folder with multiple seasons | One folder created per show — dedup by `Set` collapses all episodes of the same show |
| Movie folder, Plex TMDB map built during sync | Unchanged — `fetchPagedItems` (type=1) used |
| TV folder, Plex TMDB map built during sync | Pass 1: `type=2` builds `ratingKey → tmdbId` map. Pass 2: `type=4&sort=grandparentRatingKey:asc` walks episodes, one per show, extracting actual disk folder name from file path; exits early once all shows covered. |
| Episode has no file path in Plex | Skipped in `fetchPagedItems` and in pass 2 of `fetchPlexTmdbMap` |
| TV show has no tmdb:// GUID in Plex | Skipped — not written to map (same as today for movies) |

---

## File Map

| File | Change |
|------|--------|
| `lib/plex.ts` | Add private `dirNameFromFile(file, folderType)` helper; add `grandparentRatingKey?: string` to `PlexMetadata` type; add `folderType` param to `fetchPagedItems` (type=1 movie / type=4 TV, uses `dirNameFromFile`); refactor `fetchRecentlyAdded` to use `dirNameFromFile` (no behaviour change); add `folderType` param to `fetchPlexTmdbMap` — movie mode calls `fetchPagedItems`, TV mode has two-pass loop using `dirNameFromFile` |
| `app/api/asset-folders/[id]/create-from-plex/route.ts` | Pass `folder.type` to `fetchPagedItems` |
| `lib/sync.ts` | Pass `folder.type` to `fetchPlexTmdbMap` |
| `lib/__tests__/plex.test.ts` | New test file: movie and TV cases for `fetchPagedItems`; movie and TV cases for `fetchPlexTmdbMap` (TV: two-pass fixture with type=2 show items + type=4 episode items, including a show with no tmdb GUID to verify early-exit) |

---

## Invariants

- Private `dirNameFromFile(file, folderType)` helper centralises the `basename(dirname(file))` vs `basename(dirname(dirname(file)))` logic. Used by `fetchPagedItems`, `fetchRecentlyAdded` (refactor only), and `fetchPlexTmdbMap` TV pass 2.
- `fetchPagedItems` always sets an explicit `type` param: `type=1` for movies, `type=4` for TV. No implicit reliance on Plex defaults.
- `fetchPagedItems` is used only by `create-from-plex`. It fetches type=1 (movies) or type=4 (TV episodes) and extracts folder names from `Media.Part.file` paths only.
- `fetchPlexTmdbMap` for **movies** calls `fetchPagedItems` — unchanged behaviour.
- `fetchPlexTmdbMap` for **TV** has its own two-pass loop. Pass 1 (`type=2`) builds `ratingKey → tmdbId`. Pass 2 (`type=4&sort=grandparentRatingKey:asc`) tracks a `pendingRatingKeys` set initialised from all pass-1 ratingKeys; removes each ratingKey on first encounter regardless of whether a tmdbId was found; exits early when the set is empty. Shows without GUIDs are covered and drained correctly.
- No title+year construction is used anywhere — all folder names come from actual file paths.
- `PlexMetadata` type gains `grandparentRatingKey?: string`. No other schema, API, or UI changes.
- Deduplication for `create-from-plex` TV: caller's responsibility (`new Set` already exists). `fetchPlexTmdbMap` deduplicates by map key overwrite as today.
- `fetchRecentlyAdded` `type=2` TV bug remains out of scope — only its `dirName` extraction is refactored to use the helper.
