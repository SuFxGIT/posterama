# Match Source Icons — Design Spec

**Date:** 2026-04-16  
**Status:** Approved

## Problem

The poster card currently shows a single `Unlink` icon when a poster is unmatched and nothing when matched. This gives no information about *which* source a match came from (TMDB vs Plex). For collections, the existing `collectionMatchState` ("full" / "partial" / "none") is similarly coarse — it doesn't tell the user which source is missing.

## Goal

Replace the generic link/unlink icon with per-source brand icons: `SiThemoviedatabase` (TMDB) and `SiPlex` (Plex). Show the brand icon when matched via that source; show `Unlink` when not matched via that source.

---

## Data Layer

### `/api/asset-folders/[id]/matches` route

Add `matchSource` to the SELECT from `posterMatches` and to the `MatchResponse` type:

```ts
type MatchResponse = {
  tmdbId: number
  mediaType: "movie" | "tv"
  title: string
  year: number | null
  genres: { id: number; name: string }[]
  certification: string | null
  voteAverage: number
  posterPath: string | null
  matchSource: "plex" | "tmdb-id" | "imdb-id" | "search" | "manual" | null  // ADD
}
```

The `posterMatches.matchSource` column already exists in the schema; this is purely a query change.

### `poster-grid.tsx` — `MatchEntry` type

Add `matchSource: "plex" | "tmdb-id" | "imdb-id" | "search" | "manual" | null` to the local `MatchEntry` type to mirror the updated route response.

The grid already fetches both datasets needed:
- `matches[poster.dirTitle]?.matchSource` — for regular posters
- `collectionMatches[poster.dirTitle]?.plexRatingKey` / `?.tmdbId` — for collections

No new API endpoints or queries needed.

---

## PosterCard Props

### Remove

```ts
isMatched: boolean
collectionMatchState?: "full" | "partial" | "none"
```

### Add

```ts
matchSource?: "plex" | "tmdb-id" | "imdb-id" | "search" | "manual" | null  // regular posters
plexMatched?: boolean   // collections only
tmdbMatched?: boolean   // collections only
```

`isCollection: boolean` is an **existing prop that is retained unchanged**. The card uses it to decide which rendering path to follow: `isCollection=true` → use `plexMatched`/`tmdbMatched`; `isCollection=false` → use `matchSource`.

### Grid callsite

Regular poster:
```tsx
matchSource={matches[poster.dirTitle]?.matchSource ?? null}
```

Collection:
```tsx
plexMatched={!!collectionMatches[poster.dirTitle]?.plexRatingKey}
tmdbMatched={!!collectionMatches[poster.dirTitle]?.tmdbId}
```

### `isMatched` on `PosterItem`

`isMatched` is used by `usePosterFilters` for filtering — it remains on `PosterItem` in the posters route and in the grid's filter hook unchanged. The card simply stops receiving it as a prop.

---

## PosterCard Rendering

Remove the existing `unlinkColor` / `unlinkTooltip` logic block entirely. Replace with the following rendering rules.

### Regular posters (not collection)

| `matchSource` value | Icon rendered | Color | Tooltip |
|---|---|---|---|
| `null` (unmatched) | `<Unlink>` | `text-destructive` | "Unmatched" |
| `"plex"` | `<SiPlex>` | brand color (natural) | "Matched via Plex" |
| `"tmdb-id"` / `"imdb-id"` / `"search"` / `"manual"` | `<SiThemoviedatabase>` | brand color (natural) | "Matched via TMDB" |

### Collections (`isCollection = true`)

Two icons rendered side by side:

| Condition | TMDB slot | TMDB tooltip | Plex slot | Plex tooltip |
|---|---|---|---|---|
| Both matched | `<SiThemoviedatabase>` brand color | "Matched via TMDB" | `<SiPlex>` brand color | "Matched via Plex" |
| TMDB only | `<SiThemoviedatabase>` brand color | "Matched via TMDB" | `<Unlink>` `text-muted-foreground` | "No Plex match" |
| Plex only | `<Unlink>` `text-muted-foreground` | "No TMDB match" | `<SiPlex>` brand color | "Matched via Plex" |
| Neither matched | `<Unlink>` `text-muted-foreground` | "No TMDB match" | `<Unlink>` `text-muted-foreground` | "No Plex match" |

### Styling

- All icons `size-3.5` (matches current Unlink size)
- Each icon wrapped in `<Tooltip>` with descriptive content
- Brand icons use their natural color (not themed) — consistent with standard practice for brand icons
- Unmatched regular poster Unlink icon: `text-destructive` (matches existing behavior)
- Unmatched collection slot Unlink icons: `text-muted-foreground` (partial match is expected; red would be misleading)

### Imports

```ts
import { SiPlex, SiThemoviedatabase } from "react-icons/si"
```

`react-icons` is already installed. `lucide-react` `Unlink` import is retained (still used for unmatched state).

---

## Files Changed

| File | Change |
|---|---|
| `app/api/asset-folders/[id]/matches/route.ts` | Add `matchSource` to SELECT and `MatchResponse` type |
| `components/poster-grid.tsx` | Add `matchSource` to `MatchEntry` type; update `PosterCard` callsite props |
| `components/poster-card.tsx` | Update props, remove old unlink logic, add brand icon rendering |

---

## Out of Scope

- `PosterItem` type and posters route — unchanged
- `usePosterFilters` hook — unchanged
- Any other dialog or page — unchanged
- IMDB icon — not applicable (match sources don't include imdb as a separate display target; imdb-id source maps to TMDB icon)
