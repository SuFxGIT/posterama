# Fix: TMDB Duplicate filePath in Merged Image Responses

## Problem

Two TMDB API routes merge results from multiple TMDB endpoints:

- `app/api/tmdb/tv-images/route.ts` — combines `GET /tv/{id}/images` (show-level) with `GET /tv/{id}/season/{N}/images` (per-season). TMDB sometimes returns the same `file_path` in both responses (e.g. the main show poster also appears in season 1's poster list).
- `app/api/tmdb/collection-images/route.ts` — combines `GET /collection/{id}/images` with `GET /movie/{id}/images` per member. TMDB sometimes includes the same `file_path` in both the collection-level and member-level responses, and multiple members can share the same logo path.

After merging, the combined arrays can contain entries with duplicate `filePath` values. The component renders these with `key={img.filePath}`, producing a React duplicate-key warning and potentially omitting or duplicating rendered items.

Affected arrays per route:

| Route | Array | Source of duplicates |
|-------|-------|----------------------|
| `tv-images` | `posters` | show-level + per-season fetches |
| `collection-images` | `posters` | collection-level + per-member fetches |
| `collection-images` | `backdrops` | collection-level + per-member fetches |
| `collection-images` | `logos` | flatMapped across all member fetches |

`tv-images` backdrops and logos come from a single fetch (`showResult`) — no merge, no duplicates possible.

## Solution

Add `dedupeByFilePath` to `lib/tmdb-images.ts`. Call it in both routes after merging. The first occurrence wins — show-level and collection-level results are spread first, so they take priority over per-season / per-member duplicates.

### 1. `lib/tmdb-images.ts` — add utility

Append after the existing `mapImages` function:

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

### 2. `app/api/tmdb/tv-images/route.ts`

**Line 7** — replace existing import:
```ts
// before
import { mapImages, sortByVoteDesc, type TmdbImage, type TmdbImagesResponse } from "@/lib/tmdb-images"
// after
import { mapImages, sortByVoteDesc, dedupeByFilePath, type TmdbImage, type TmdbImagesResponse } from "@/lib/tmdb-images"
```

**Line 95** — replace `posters` line in the response object:
```ts
// before
    posters:   [...sortByVoteDesc(showPosters), ...sortByVoteDesc(allSeasonPosters)],
// after
    posters:   dedupeByFilePath([...sortByVoteDesc(showPosters), ...sortByVoteDesc(allSeasonPosters)]),
```

Backdrops and logos are unchanged — they come from `showResult` only.

### 3. `app/api/tmdb/collection-images/route.ts`

**Line 7** — replace existing import:
```ts
// before
import { mapImages, sortByVoteDesc, type TmdbImagesResponse } from "@/lib/tmdb-images"
// after
import { mapImages, sortByVoteDesc, dedupeByFilePath, type TmdbImagesResponse } from "@/lib/tmdb-images"
```

**Lines 123–125** — replace all three lines in the response object:
```ts
// before
    posters:   [...sortByVoteDesc(collPosters),   ...sortByVoteDesc(memberPosters)],
    backdrops: [...sortByVoteDesc(collBackdrops), ...sortByVoteDesc(memberBackdrops)],
    logos:     sortByVoteDesc(memberLogos),
// after
    posters:   dedupeByFilePath([...sortByVoteDesc(collPosters),   ...sortByVoteDesc(memberPosters)]),
    backdrops: dedupeByFilePath([...sortByVoteDesc(collBackdrops), ...sortByVoteDesc(memberBackdrops)]),
    logos:     dedupeByFilePath(sortByVoteDesc(memberLogos)),
```

Note: `fetchCollection` returns `logos: []`, so collection-level logos never contribute — but logos are still deduped across member results for consistency.

## Testing

Test file: `lib/__tests__/tmdb-images.test.ts` — **already exists**. Test runner: `npm test` (vitest).

**Line 3** — extend the existing import to add `dedupeByFilePath`:
```ts
// before
import { mapImage, sortByVoteDesc, mapImages } from "@/lib/tmdb-images"
// after
import { mapImage, sortByVoteDesc, mapImages, dedupeByFilePath } from "@/lib/tmdb-images"
```

Then append a new `describe("dedupeByFilePath")` block at the end of the file:

Three cases:

```ts
describe("dedupeByFilePath", () => {
  it("keeps the first occurrence when filePath is duplicated", () => {
    const imgs = [
      { filePath: "/a.jpg", seasonNumber: null },
      { filePath: "/a.jpg", seasonNumber: 1 },  // duplicate — different seasonNumber
      { filePath: "/b.jpg", seasonNumber: null },
    ]
    expect(dedupeByFilePath(imgs)).toEqual([
      { filePath: "/a.jpg", seasonNumber: null },
      { filePath: "/b.jpg", seasonNumber: null },
    ])
  })

  it("returns an empty array unchanged", () => {
    expect(dedupeByFilePath([])).toEqual([])
  })

  it("returns an array with no duplicates unchanged", () => {
    const imgs = [
      { filePath: "/a.jpg" },
      { filePath: "/b.jpg" },
    ]
    expect(dedupeByFilePath(imgs)).toEqual(imgs)
  })
})
```

## Scope

- `lib/tmdb-images.ts` — add `dedupeByFilePath` utility
- `lib/__tests__/tmdb-images.test.ts` — add `describe("dedupeByFilePath")` block (file already exists)
- `app/api/tmdb/tv-images/route.ts` — import line + one response assembly line
- `app/api/tmdb/collection-images/route.ts` — import line + three response assembly lines
- No UI changes, no schema changes, no new API endpoints.

## Out of Scope

- Deduplicating `tv-images` backdrops/logos — single-source, no merge, no duplicates possible.
- Deduplicating in the component — fix belongs at the merge point in the routes.
