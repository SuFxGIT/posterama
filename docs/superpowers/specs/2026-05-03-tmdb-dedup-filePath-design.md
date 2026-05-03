# TMDB Duplicate filePath Design

## Problem

Two TMDB API routes merge results from multiple TMDB endpoints:

- `tv-images/route.ts`: combines `GET /tv/{id}/images` (show-level) with `GET /tv/{id}/season/{N}/images` (per-season)
- `collection-images/route.ts`: combines `GET /collection/{id}/images` with `GET /movie/{id}/images` per member

TMDB sometimes returns the same `file_path` across both endpoints in each pair. After merging, the combined `posters` (and `backdrops`) arrays contain duplicate `filePath` values. In the UI, `filteredImages.map((img) => <button key={img.filePath}>…)` then produces a React duplicate-key warning.

## Fix

Add a `dedupeByFilePath` utility to `lib/tmdb-images.ts`. Call it in both routes after merging, preserving the first occurrence (show-level / collection-level wins, since those arrays are placed first in the spread).

### `lib/tmdb-images.ts`

Add:

```ts
export function dedupeByFilePath<T extends { filePath: string }>(images: T[]): T[] {
  const seen = new Set<string>()
  return images.filter((i) => {
    if (seen.has(i.filePath)) return false
    seen.add(i.filePath)
    return true
  })
}
```

### `app/api/tmdb/tv-images/route.ts`

Import `dedupeByFilePath` and wrap the merged posters:

```ts
posters: dedupeByFilePath([...sortByVoteDesc(showPosters), ...sortByVoteDesc(allSeasonPosters)]),
```

### `app/api/tmdb/collection-images/route.ts`

Import `dedupeByFilePath` and wrap both merged arrays:

```ts
posters:   dedupeByFilePath([...sortByVoteDesc(collPosters),   ...sortByVoteDesc(memberPosters)]),
backdrops: dedupeByFilePath([...sortByVoteDesc(collBackdrops), ...sortByVoteDesc(memberBackdrops)]),
```

## Scope

- No UI changes.
- No schema changes.
- No new API endpoints.
- No changes to `filteredImages` or the component.

## Out of Scope

- Deduplicating logos (each source has its own logos endpoint; cross-source logo duplication has not been observed).
