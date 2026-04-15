# Poster Info Dialog — Design Spec

**Date:** 2026-04-14  
**Status:** Approved

---

## Overview

Add an "Info" action to the `…` dropdown menu on every poster card (matched and unmatched). Clicking it opens a `PosterInfoDialog` that displays all metadata held in the database for that item. For TV shows, a season poster carousel renders at the bottom showing all seasons. The dialog also surfaces the Match / Fix Match action so the user can jump straight into a match workflow from the info view.

---

## Design

### 1. API route — `GET /api/asset-folders/[id]/posters/[title]/info`

New route created at `app/api/asset-folders/[id]/posters/[title]/info/route.ts`.

**Behaviour:**
- Validates the `id` param against the DB (404 if folder not found).
- Decodes + sanitises the `title` param with the existing `sanitizeTitlePath` helper.
- LEFT JOINs `posterMatches` and `mediaItems` (on `tmdbId + mediaType`) for this `folderId + title`.
- Queries all `seasonPosterStates` rows for this `folderId + dirTitle`, ordered by `seasonNumber`.
- Returns a single JSON object with shape:

```ts
type PosterInfoResponse = {
  dirTitle: string
  folderLabel: string
  folderPath: string
  match: {
    tmdbId: number
    mediaType: "movie" | "tv"
    matchSource: string | null
    matchedAt: number
  } | null
  media: {
    title: string
    originalTitle: string | null
    year: number | null
    overview: string | null
    tagline: string | null
    genres: { id: number; name: string }[]
    runtime: number | null          // movies only
    voteAverage: number | null
    imdbId: string | null
    certification: string | null
    status: string | null
    originalLanguage: string | null
    numberOfSeasons: number | null  // tv only
    numberOfEpisodes: number | null // tv only
    firstAirDate: string | null     // tv only
    lastAirDate: string | null      // tv only
    inProduction: boolean | null    // tv only
    networks: { id: number; name: string }[] // tv only
  } | null
  seasons: { seasonNumber: number; hasPoster: boolean }[]
}
```

- `match` is null when the item has no entry in `posterMatches`.
- `media` is null when no match exists or no `mediaItems` row is found.
- `seasons` is an empty array for movies and unmatched items.
- Returns `404` for unknown folder, `403` for path traversal, `400` for decode failure.

---

### 2. Season thumbnail route — `GET /api/asset-folders/[id]/thumb/[title]/season/[n]`

New route at `app/api/asset-folders/[id]/thumb/[title]/season/[n]/route.ts`.

**Behaviour:**
- Validates folder from DB; sanitises title path with `sanitizeTitlePath`.
- Finds the first file in `titleDir` matching `/^Season{n}\./i` (e.g. `Season3.jpg`).
- Returns `404` if no matching file exists.
- Generates and caches a WebP thumbnail using the same Sharp pipeline as the main thumb route:
  - `THUMB_W × THUMB_H`, `fit: "cover"`, `position: "top"`, `quality: THUMB_QUALITY`.
  - Cache path from new `seasonThumbCachePath(folderId, decodedTitle, seasonNumber)` helper.
  - Source-newer invalidation (same logic as main thumb route).
- Streams the cached WebP with `Cache-Control: public, max-age=31536000, immutable`.

---

### 3. `seasonThumbCachePath` helper — `lib/thumbnails.ts`

Add alongside the existing `thumbCachePath`:

```ts
export function seasonThumbCachePath(
  folderId: string,
  decodedTitle: string,
  seasonNumber: number
): string {
  const hash = createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)
  return join(THUMBS_DIR, `${folderId}_${hash}_s${seasonNumber}.webp`)
}
```

Cache key is `{folderId}_{titleHash}_s{n}.webp` — avoids collision with the main poster thumb.

---

### 4. `PosterInfoDialog` component — `components/poster-info-dialog.tsx`

Client component. Props:

```ts
type PosterInfoDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  folderId: string
  dirTitle: string
  isMatched: boolean
  onMatchClick: () => void
}
```

**Data fetching:**
- Uses TanStack Query `useQuery` with `queryKey: ["poster-info", folderId, dirTitle]` and `enabled: open`.
- Fetches `GET /api/asset-folders/{folderId}/posters/{encodeURIComponent(dirTitle)}/info`.
- While loading: Dialog body shows a spinner (centred). No stale-time — always fresh on open.

**`isMatched` prop usage:**
- Used only to render the correct footer button label (`"Match"` vs `"Fix Match"`) during the loading state before `data` resolves. Once data is available, use `data.match !== null` for all matched/unmatched logic.

**Dialog sizing:**
- `DialogContent` class: `sm:max-w-3xl flex flex-col max-h-[90vh]`
- Header, separator, footer, and carousel are `shrink-0` — they never scroll.
- Only the metadata body scrolls (`overflow-y-auto flex-1 min-h-0`).

**Dialog layout:**

```
DialogContent  (sm:max-w-3xl, flex col, max-h-90vh)
│
├── DialogHeader  (shrink-0, flex row, gap-4, items-start, p-6)
│     ├── Poster  (w-24 h-36 — 2:3, rounded-sm, object-cover)
│     └── right col (flex-1)
│           top row (flex, items-center, gap-2):
│             Title · Year (flex-1)
│             [folderLabel Badge]  [Movie/TV Badge]  ← right-aligned
│           subtitle: {folderPath}/{dirTitle}  (muted, text-xs, mt-0.5)
│
├── Separator  (shrink-0)
│
├── <div flex-1 overflow-y-auto p-6>  ← scrollable metadata body
│     Genre badges  (flex-wrap, gap-1)
│     ┌─────────────────────┬──────────────────────┐
│     │ Rating   8.2 / 10   │ Runtime   142 min    │  ← 2-col key/value grid
│     │ Status   Released   │ Language  en         │
│     │ Cert     PG-13      │ IMDB      tt1234567  │
│     │ TMDB ID  12345      │ Matched   via search │
│     └─────────────────────┴──────────────────────┘
│     Overview  (full-width paragraph below grid)
│     Tagline   (muted, italic)
│     (TV) First air · Last air · Networks · In production
│
├── (TV only) Separator + season section  (shrink-0)
│     header row: "Season Posters"  +  [9 / 12 seasons ▾] Popover trigger
│       Popover content: "Missing: Season 3 · Season 7 · Season 11"
│     <Carousel opts={{ align: "start" }}>
│       [Season 1] [Season 2] [❌ Season 3] [Season 4] …
│     </Carousel>
│
└── DialogFooter  (shrink-0)
      [Match / Fix Match]  [Close]
```

**Poster in header:** `w-24 h-36` (96×144 px, 2:3 portrait — matches `THUMB_W=200 × THUMB_H=300` ratio). Rendered as `<img src="/api/asset-folders/{folderId}/thumb/{encodedTitle}" …>` with `object-cover`. Shows `ImageOff` placeholder (`bg-muted`, centred icon) if the image fails to load.

**Metadata key/value grid:** `grid grid-cols-2 gap-x-6 gap-y-1 text-xs`. Each cell: label (`text-muted-foreground`) + value. Fields omitted when null/undefined.

**Season count pill:**
- Renders only when `seasons.length > 0` (the API guarantees this is empty for movies and unmatched items; no `mediaType` check needed in the component).
- Count: number of seasons with `hasPoster: true` / total seasons.
- Clicking opens a shadcn `Popover`.
- Popover content: comma-separated list of `"Season {n}"` for seasons where `hasPoster` is false, or `"All seasons have posters"` if none are missing.
- If all seasons have posters, pill renders as non-interactive (no popover trigger).

**Season carousel:**
- Renders only when `seasons.length > 0` (same guard as the count pill).
- Uses the shadcn `Carousel` component with `opts={{ align: "start" }}`.
- One `CarouselItem` per season, fixed width (e.g. `basis-1/4`).
- Slot with `hasPoster: true`: `<img src="/api/asset-folders/{folderId}/thumb/{encodedTitle}/season/{n}" …>` in a 2:3 ratio container.
- Slot with `hasPoster: false`: same 2:3 container, `bg-muted`, centred `ImageOff` icon.
- Each slot shows `"Season {n}"` label below the image.

**Unmatched state:**
- Main poster image renders the same as matched (thumb route, `ImageOff` fallback). Many unmatched items have a poster file on disk and it should display.
- Body shows: `"No TMDB match"` muted notice + directory name + folder label only. No metadata fields.
- Footer shows `Match` button (not Fix Match).

**Footer match action:**
- Fires `onMatchClick()` which triggers the grid's existing `setMatchDialogTitle`. The `MatchDialog` opens on top via Radix portal stacking; `PosterInfoDialog` stays open underneath.

**Error state:**
- If the info fetch fails, show a muted error message in the dialog body. Footer still renders.

---

### 5. `PosterCard` — `components/poster-card.tsx`

Add optional prop `onInfoClick?: () => void`.

Add a `DropdownMenuItem` labelled **"Info"** at the top of the dropdown menu (before "Match" / "Fix Match"). Only renders if `onInfoClick` is provided.

```tsx
{onInfoClick && (
  <DropdownMenuItem onSelect={onInfoClick}>
    <Info className="size-4" />
    Info
  </DropdownMenuItem>
)}
```

Import `Info` from `lucide-react`.

---

### 6. `PosterGrid` — `components/poster-grid.tsx`

Following the existing `matchDialogTitle` / `collectionMatchTitle` pattern:

**State:**
```ts
const [infoDialogTitle, setInfoDialogTitle] = React.useState<string | null>(null)
```

**Wire into card:**
```tsx
onInfoClick={() => setInfoDialogTitle(poster.dirTitle)}
```

**Mount dialog:**
```tsx
{infoDialogTitle !== null && (
  <PosterInfoDialog
    open={true}
    onOpenChange={(open) => { if (!open) setInfoDialogTitle(null) }}
    folderId={folderId}
    dirTitle={infoDialogTitle}
    isMatched={matches[infoDialogTitle] !== undefined}
    onMatchClick={() => setMatchDialogTitle(infoDialogTitle)}
  />
)}
```

Import `PosterInfoDialog` from `@/components/poster-info-dialog`.

---

## Files Changed

| File | Change |
|------|--------|
| `components/ui/carousel.tsx` | Install shadcn carousel component |
| `lib/thumbnails.ts` | Add `seasonThumbCachePath` helper |
| `app/api/asset-folders/[id]/posters/[title]/info/route.ts` | New GET info route |
| `app/api/asset-folders/[id]/thumb/[title]/season/[n]/route.ts` | New season thumb route |
| `components/poster-info-dialog.tsx` | New dialog component |
| `components/poster-card.tsx` | Add `onInfoClick?` prop + "Info" menu item |
| `components/poster-grid.tsx` | Add `infoDialogTitle` state, wire callbacks, mount `PosterInfoDialog` |

---

## Error Handling

- **Folder not found:** Route returns 404; component shows error state.
- **Path traversal / invalid path:** `sanitizeTitlePath` returns an error with `.status` (403 for traversal, 400 for decode failure). Routes must forward `sanitized.status` directly — do not hardcode 400.
- **Season thumb missing:** Route returns 404; carousel slot falls back to `ImageOff` placeholder.
- **Main poster missing:** Thumb route returns 404; main poster image falls back to `ImageOff`.
- **TMDB data missing:** `media` field is null; dialog renders gracefully with available disk info only.

---

## Non-Goals

- No TMDB re-fetch from the info dialog — data shown is what's in the DB.
- No season thumbnail bulk pre-generation — thumbnails are generated on demand per carousel slot.
- No edit actions inside the info dialog (editing is via the existing "Edit poster" menu item).
- No collection info in the dialog (collections are a separate concern).
