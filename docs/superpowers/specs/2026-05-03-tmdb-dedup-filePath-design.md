# Fix: TMDB Duplicate filePath in Merged Image Responses

## Problem

Two TMDB API routes merge results from multiple TMDB endpoints:

- `app/api/tmdb/tv-images/route.ts` — combines `GET /tv/{id}/images` (show-level) with `GET /tv/{id}/season/{N}/images` (per-season). TMDB sometimes returns the same `file_path` in both responses (e.g. the main show poster also appears in season 1's poster list).
- `app/api/tmdb/collection-images/route.ts` — combines `GET /collection/{id}/images` with `GET /movie/{id}/images` per member. TMDB sometimes includes the same `file_path` in both the collection-level and member-level responses.

After merging, the combined arrays can contain entries with duplicate `filePath` values. The component renders these with `key={img.filePath}`, producing a React duplicate-key warning and potentially omitting or duplicating rendered items.

Affected arrays:
- `tv-images`: `posters` (show-level + per-season)
- `collection-images`: `posters` and `backdrops` (collection-level + per-member), and `logos` (flatMapped across all member results — multiple members can return the same logo path)

## Solution

Add a `dedupeByFilePath` utility to `lib/tmdb-images.ts` and call it in both routes after merging. The first occurrence wins — show-level and collection-level results are placed first in the merged arrays, so those take priority over per-season / per-member results.

### 1. `lib/tmdb-images.ts` — add utility

```ts
/** Removes duplicate entries by filePath, keeping the first occurrence. */
export function dedupeByFilePath<T extends { filePath: string }>(images: T[]): T[] {
  const seen = new Set<string>()
  return images.filter((i) => {
    if (seen.has(i.filePath)) return false
    seen.add(i.filePath)
    return true
  })
}
```

### 2. `app/api/tmdb/tv-images/route.ts` — updated import and call site

Updated import line (add `dedupeByFilePath`):
```ts
import { mapImages, sortByVoteDesc, dedupeByFilePath, type TmdbImage, type TmdbImagesResponse } from "@/lib/tmdb-images"
```

Updated response assembly (posters only — backdrops and logos in this route come from a single source and cannot contain cross-source duplicates):
```ts
posters: dedupeByFilePath([...sortByVoteDesc(showPosters), ...sortByVoteDesc(allSeasonPosters)]),
```

### 3. `app/api/tmdb/collection-images/route.ts` — updated import and call sites

Updated import line (add `dedupeByFilePath`):
```ts
import { mapImages, sortByVoteDesc, dedupeByFilePath, type TmdbImagesResponse } from "@/lib/tmdb-images"
```

Updated response assembly. Posters and backdrops merge collection-level and member-level results. Logos have no collection-level source (`fetchCollection` returns `logos: []`), but are flatMapped across all members and can contain the same path from different movies:
```ts
posters:   dedupeByFilePath([...sortByVoteDesc(collPosters),   ...sortByVoteDesc(memberPosters)]),
backdrops: dedupeByFilePath([...sortByVoteDesc(collBackdrops), ...sortByVoteDesc(memberBackdrops)]),
logos:     dedupeByFilePath(sortByVoteDesc(memberLogos)),
```

## Testing

`lib/tmdb-images.ts` is a pure utility module — unit test `dedupeByFilePath` directly:

- Deduplicate an array where the second occurrence has a different `seasonNumber` — first entry is kept.
- Empty array returns empty array.
- Array with no duplicates is returned unchanged.

Test file: `lib/__tests__/tmdb-images.test.ts` (create new).

## Scope

- `lib/tmdb-images.ts` — add utility + unit tests
- `app/api/tmdb/tv-images/route.ts` — import + one call site change
- `app/api/tmdb/collection-images/route.ts` — import + three call site changes (posters, backdrops, logos)
- No UI changes, no schema changes, no new API endpoints.

## Out of Scope

- Deduplicating logos in `tv-images` — logos there come from a single source (`showResult?.logos`), no merge occurs.
- Deduplicating in the component — the fix belongs at the merge point in the API routes, not as a defensive client-side workaround.
