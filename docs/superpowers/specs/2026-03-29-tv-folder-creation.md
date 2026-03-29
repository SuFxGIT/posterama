# TV Folder Creation from Plex — Design Spec

**Date:** 2026-03-29
**Status:** Approved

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

**For `folderType === "movie"` (unchanged behaviour):**
- No `type` filter added to request
- `dirName = basename(dirname(file))` — parent folder of the file

**For `folderType === "tv"`:**
- Add `type=4` to request (Plex type code for episode items, which carry file paths)
- `dirName = basename(dirname(dirname(file)))` — grandparent folder = show folder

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

Passes `folderType` through to `fetchPagedItems`. The returned `dirName → tmdbId` map will produce show-folder names for TV libraries, which is what `syncFolder` needs to match against scanned directory names. Episode items (`type=4`) carry the parent show's `tmdb://` GUID, so the extracted tmdbId is the show ID — correct for matching against show-folder directory names.

The `type=4` approach fetches episode-level items, meaning a TV library with 100 shows averaging 100 episodes yields ~10,000 items per paginated sweep vs. ~100 at show level. This is an accepted tradeoff — it is the only Plex endpoint that returns file paths for TV items, and the pagination loop already handles large result sets.

### 3. Update callers

| Caller | File | Change |
|--------|------|--------|
| `create-from-plex` route | `app/api/asset-folders/[id]/create-from-plex/route.ts` | Pass `folder.type` to `fetchPagedItems` |
| `syncFolder` | `lib/sync.ts` | Pass `folder.type` (already available on `AssetFolder`) to `fetchPlexTmdbMap` |

### 4. Behaviour table

| Scenario | Result |
|----------|--------|
| Movie folder, `create-from-plex` called | Unchanged — `basename(dirname(file))` as before |
| TV folder, `create-from-plex` called | Episodes fetched with `type=4`; `basename(dirname(dirname(file)))` extracts show folder name per episode; existing `new Set(allNames)` deduplication produces one folder per show |
| TV folder with multiple seasons | One folder created per show — dedup by `Set` collapses all episodes of the same show |
| TV folder, Plex TMDB map built during sync | Same TV-episode extraction used; `dirName → tmdbId` map keys are show folder names, matching scanned directory names |
| Episode has no file path in Plex | Skipped (same as today for movies) |

---

## File Map

| File | Change |
|------|--------|
| `lib/plex.ts` | Add `folderType` param to `fetchPagedItems`; for TV: add `type=4` to request, use `dirname(dirname(file))` for dirName (callers handle dedup as before); add `folderType` param to `fetchPlexTmdbMap`, pass through |
| `app/api/asset-folders/[id]/create-from-plex/route.ts` | Pass `folder.type` to `fetchPagedItems` |
| `lib/sync.ts` | Pass `folder.type` to `fetchPlexTmdbMap` |
| `lib/__tests__/plex.test.ts` | New test file: movie and TV cases for `fetchPagedItems`, pagination + dedup |

---

## Invariants

- The `type=4` filter is only applied for TV — movie behaviour is byte-for-byte unchanged
- Deduplication for TV is the caller's responsibility, as it is today for movies — `create-from-plex` uses `new Set`, `fetchPlexTmdbMap` uses map key overwrite; `fetchPagedItems` returns raw per-page results
- No changes to the API surface, schema, UI, or sync logic beyond the two call sites above
- No changes to `fetchRecentlyAdded` — it uses `type=2` for TV and is out of scope for this spec
