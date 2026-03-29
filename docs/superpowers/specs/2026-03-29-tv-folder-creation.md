# TV Folder Creation from Plex — Design Spec

**Date:** 2026-03-29
**Status:** Approved

## Goal

Fix `fetchPagedItems` in `lib/plex.ts` so that creating empty stub folders from a Plex TV library actually produces show-level folders (e.g. `Breaking Bad (2008)/`) instead of nothing. The same fix propagates to `fetchPlexTmdbMap`, which also calls `fetchPagedItems` and is used during sync to pre-populate TMDB IDs from Plex GUIDs.

---

## Problem

`fetchPagedItems` calls `/library/sections/{key}/all` without a `type` filter. For a movie library this works — movie items have `Media.Part.file` paths. For a TV library, the same endpoint returns show-level items which have no `Media.Part.file`, so `items` is always empty and zero folders are created.

`fetchRecentlyAdded` in the same file already solves this for recently-added TV episodes by requesting `type=4` (episodes) and using `basename(dirname(dirname(file)))` to climb from episode file → season folder → show folder. `fetchPagedItems` should use the same logic when `folderType === "tv"`.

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
- After collecting all items across all pages, deduplicate by `dirName` before returning (a multi-season show produces many episodes but one show folder)

`totalSize` from Plex is episode count for TV libraries. The pagination loop in callers remains correct — it iterates until `offset >= total` which still terminates when all episodes have been fetched.

### 2. Add `folderType` parameter to `fetchPlexTmdbMap`

```ts
export async function fetchPlexTmdbMap(
  baseUrl: string,
  token: string,
  libraryKeys: string[],
  folderType: "movie" | "tv"
): Promise<Record<string, number>>
```

Passes `folderType` through to `fetchPagedItems`. The returned `dirName → tmdbId` map will produce show-folder names for TV libraries, which is what `syncFolder` needs to match against scanned directory names.

### 3. Update callers

| Caller | File | Change |
|--------|------|--------|
| `create-from-plex` route | `app/api/asset-folders/[id]/create-from-plex/route.ts` | Pass `folder.type` to `fetchPagedItems` |
| `syncFolder` | `lib/sync.ts` | Pass `folder.type` (already available on `AssetFolder`) to `fetchPlexTmdbMap` |

### 4. Behaviour table

| Scenario | Result |
|----------|--------|
| Movie folder, `create-from-plex` called | Unchanged — `basename(dirname(file))` as before |
| TV folder, `create-from-plex` called | Episodes fetched with `type=4`; `basename(dirname(dirname(file)))` extracts show folder; deduped show names written as directories |
| TV folder with multiple seasons | One folder created per show, not per season or episode |
| TV folder, Plex TMDB map built during sync | Same TV-episode extraction used; `dirName → tmdbId` map keys are show folder names, matching scanned directory names |
| Episode has no file path in Plex | Skipped (same as today for movies) |

---

## File Map

| File | Change |
|------|--------|
| `lib/plex.ts` | Add `folderType` param to `fetchPagedItems`; TV path: `type=4`, grandparent dirname, dedup; add `folderType` param to `fetchPlexTmdbMap`, pass through |
| `app/api/asset-folders/[id]/create-from-plex/route.ts` | Pass `folder.type` to `fetchPagedItems` |
| `lib/sync.ts` | Pass `folder.type` to `fetchPlexTmdbMap` |
| `lib/__tests__/plex.test.ts` | New test file: movie and TV cases for `fetchPagedItems`, pagination + dedup |

---

## Invariants

- The `type=4` filter is only applied for TV — movie behaviour is byte-for-byte unchanged
- Deduplication for TV happens after all pages are fetched (within `fetchPagedItems`), not in the caller
- `fetchPlexTmdbMap` deduplication is implicit — the GUID map is keyed by `dirName`; duplicate show entries simply overwrite with the same tmdbId
- No changes to the API surface, schema, UI, or sync logic beyond the two call sites above
- No changes to `fetchRecentlyAdded` — it already handles TV correctly and is independent
