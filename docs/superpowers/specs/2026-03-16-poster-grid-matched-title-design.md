# Poster Grid — Display Matched TMDB Title & Year — Design Spec

## Goal

Display the TMDB title and year on each poster card when a match exists in the database. For unmatched posters, show the folder name with an "Unmatched" badge instead of a year or "Collection" badge. The search bar searches against the displayed title.

---

## Current Behaviour

```
disk dir name ("Dune (2021)")
  → GET /api/asset-folders/{id}/posters → PosterItem.title (raw dir name)
  → PosterCard.parsePosterTitle() → regexes out "(2021)" for display
  → shows year badge if found, "Collection" badge if not
```

The match data (`title`, `year`) is already fetched separately by `poster-grid.tsx` via `GET /api/asset-folders/{id}/matches`, but only used for `isMatched` indicator — the TMDB title and year are never surfaced on the card.

---

## Approach: Enrich the `/posters` Response

The `/posters` endpoint performs the DB join server-side, returning enriched items that include the TMDB display title and year alongside the raw dir name. The frontend no longer parses folder names for display purposes. The separate `/matches` endpoint is retained for the match dialog (it carries genres, voteAverage, certification, posterPath which the card doesn't need).

---

## Type Changes

### `lib/posters.ts` — `PosterItem`

Replace the current type with an enriched shape:

```ts
export type PosterItem = {
  dirTitle: string        // raw filesystem directory name — used as key for mutations, thumb URL, match lookups
  displayTitle: string    // TMDB title if matched; parsed folder title (without year suffix) if unmatched
  year: number | null     // TMDB year if matched; year parsed from folder name if unmatched and parseable; null otherwise
  isMatched: boolean      // true → show year badge; false → show "Unmatched" badge
  thumbUrl: string
  hasPoster: boolean
  modifiedAt: number
}
```

`dirTitle` replaces the old `title` field everywhere it was used as a filesystem/API key. `displayTitle` is the human-readable title for rendering and searching.

---

## API: `GET /api/asset-folders/[id]/posters`

**File:** `app/api/asset-folders/[id]/posters/route.ts`

After scanning the filesystem, query `posterMatches` joined with `mediaItems` for all rows in this folder. Build a lookup map `dirTitle → { mediaTitle, year }`. For each directory entry:

- If in the match map → `displayTitle = match.mediaTitle`, `year = match.year`, `isMatched = true`
- If not matched → call `parseDirectoryTitle(dirName)` and apply this strategy mapping:
  - `strategy === "search"` → `displayTitle = parsed.title`, `year = parsed.year`
  - `strategy === "tmdb-id"` → `displayTitle = dirName`, `year = null`
  - `strategy === "imdb-id"` → `displayTitle = dirName`, `year = null`
  - `strategy === "none"` → `displayTitle = dirName`, `year = null`

  In all unmatched cases: `isMatched = false`

Drizzle query pattern (single indexed query, no N+1):

```ts
const matchRows = db
  .select({
    dirTitle: posterMatches.title,
    mediaTitle: mediaItems.title,
    year: mediaItems.year,
  })
  .from(posterMatches)
  .innerJoin(
    mediaItems,
    and(
      eq(posterMatches.tmdbId, mediaItems.tmdbId),
      eq(posterMatches.mediaType, mediaItems.mediaType)
    )
  )
  .where(eq(posterMatches.folderId, id))
  .all()
```

After building the enriched items array, update the existing `sort()` call: `a.title.localeCompare(b.title)` → `a.dirTitle.localeCompare(b.dirTitle)`.

---

## Component: `components/poster-card.tsx`

**Remove** `parsePosterTitle()` — this local function duplicates logic that now lives server-side. The card becomes purely presentational.

**New props shape:**

```ts
type PosterCardProps = {
  dirTitle: string       // used for: alt text, delete, match dialog key — never displayed
  displayTitle: string   // rendered in the <p> title element
  year: number | null
  isMatched: boolean
  thumbUrl: string
  cardWidth: number
  hasPoster: boolean
  onDeleteFolder?: () => void
  onEditPoster?: () => void
  isMatchEligible?: boolean
  onMatchClick?: () => void
}
```

**Badge logic:**

```tsx
{isMatched ? (
  year ? (
    <Badge variant="secondary">{year}</Badge>
  ) : (
    <Badge variant="outline">Collection</Badge>
  )
) : (
  <Badge variant="destructive">Unmatched</Badge>
)}
```

- Matched with year → year badge (secondary)
- Matched without year (e.g. a collection) → "Collection" badge (outline)
- Unmatched → "Unmatched" badge (destructive)

---

## Component: `components/poster-grid.tsx`

- Update `PosterCard` call site: pass `dirTitle`, `displayTitle`, `year`, `isMatched` from the enriched `PosterItem` instead of the old `title`
- `isMatchEligible`: currently `parseDirectoryTitle(poster.title).strategy !== "none" || (poster.title in matches)`. After the change: `poster.isMatched || parseDirectoryTitle(poster.dirTitle).strategy !== "none"`. The `matches` query result is still needed for the match dialog's `currentMatch` — retain it.
- The existing `parsedTitle={parseDirectoryTitle(matchDialogTitle)}` prop passed to `<MatchDialog>` is retained unchanged — `matchDialogTitle` now stores `dirTitle` (same raw string type), so the call is semantically identical.
- Delete confirmation dialog: references `poster.title` → change to `poster.dirTitle` (the dialog shows the folder name, which is the right identifier)
- `matchDialogTitle` state stores `dirTitle` (string used as key into `matches`)

---

## Hook: `hooks/use-poster-filters.ts`

- Search: change `p.title.toLowerCase().includes(q)` → `p.displayTitle.toLowerCase().includes(q)`
- Sort `asc`/`desc`: change `a.title.localeCompare(b.title)` → `a.displayTitle.localeCompare(b.displayTitle)`
- Sort `newest`/`oldest`: unchanged (by `modifiedAt`)
- Update `PosterItem` usages — `p.title` is now `p.displayTitle`

---

## Files Changed

| File | Change |
|------|--------|
| `lib/posters.ts` | Redefine `PosterItem` type: `title` → `dirTitle` + `displayTitle` + `year` + `isMatched` |
| `app/api/asset-folders/[id]/posters/route.ts` | Add DB join for match data; enrich each item before returning |
| `components/poster-card.tsx` | Remove `parsePosterTitle`; accept `dirTitle`/`displayTitle`/`year`/`isMatched` props; update badge logic |
| `components/poster-grid.tsx` | Pass enriched fields to `PosterCard`; update `isMatchEligible` logic; fix delete dialog and matchDialogTitle to use `dirTitle` |
| `hooks/use-poster-filters.ts` | Search and sort against `displayTitle` |

No migrations. No new DB tables. No new API routes.

---

## Constraints

- `parseDirectoryTitle` from `lib/utils.ts` is used server-side in the posters route (for unmatched title/year extraction) and client-side in `poster-grid.tsx` (for `isMatchEligible` and the unchanged `parsedTitle` prop on `<MatchDialog>`). No changes to `lib/utils.ts`.
- The local `parsePosterTitle` regex in `poster-card.tsx` is deleted — not extracted, not reused. It has no callers outside that file.
- `dirTitle` is kept on the type because it is required as a stable key for: thumbnail URL construction, delete mutation, match dialog `dirTitle` prop, and `matches[dirTitle]` lookup.
- `Badge variant="destructive"` for Unmatched — consistent with error/warning semantics in the existing badge usage.
- The `/matches` endpoint and its `MatchEntry` type in `poster-grid.tsx` are retained unchanged — the match dialog depends on genres, voteAverage, etc.
