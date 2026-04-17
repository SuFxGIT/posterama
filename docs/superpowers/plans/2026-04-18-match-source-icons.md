# Match Source Icons Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the generic Unlink match-status icon on poster cards with per-source brand icons (SiPlex, SiThemoviedatabase), and show two independent icons for collection cards.

**Architecture:** Add `matchSource` to the matches API response, update `MatchEntry` type in the grid, then swap `PosterCard` props from `isMatched`/`collectionMatchState` to `matchSource`/`plexMatched`/`tmdbMatched` — updating the grid callsite at the same time so the codebase is never in a broken state.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, drizzle-orm, react-icons/si, lucide-react, Tailwind v4, shadcn/ui

---

## File Map

| File | Change |
|------|--------|
| `app/globals.css` | Add `--brand-plex` and `--brand-tmdb` CSS variables |
| `app/api/asset-folders/[id]/matches/route.ts` | Add `matchSource` to `MatchResponse` type + SELECT |
| `components/poster-grid.tsx` | Add `matchSource` to `MatchEntry` type; update `PosterCard` callsite |
| `components/poster-card.tsx` | Replace `isMatched`/`collectionMatchState` props with `matchSource`/`plexMatched`/`tmdbMatched`; update rendering |

---

## Task 1: Matches API — expose `matchSource`

**Skills:** `none`

**Files:**
- Modify: `app/api/asset-folders/[id]/matches/route.ts`

- [ ] **Step 1: Update `MatchResponse` type**

In the `MatchResponse` type at the top of the file, add `matchSource`:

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

- [ ] **Step 2: Add `matchSource` to the SELECT**

In the `GET` handler's `.select({...})` object, add:

```ts
matchSource: posterMatches.matchSource,
```

alongside the existing `dirTitle`, `tmdbId`, etc. fields.

- [ ] **Step 3: Add `matchSource` to the record constructor**

In the `for (const row of rows)` loop, add `matchSource` to the object being assigned:

```ts
record[row.dirTitle] = {
  tmdbId: row.tmdbId,
  mediaType: row.mediaType as "movie" | "tv",
  title: row.mediaTitle,
  year: row.year,
  genres: row.genres
    ? (JSON.parse(row.genres) as { id: number; name: string }[])
    : [],
  certification: row.certification,
  voteAverage: row.voteAverage ?? 0,
  posterPath: row.posterPath,
  matchSource: row.matchSource ?? null,  // ADD
}
```

- [ ] **Step 4: Update `MatchEntry` type in `poster-grid.tsx`**

In `components/poster-grid.tsx`, find the local `MatchEntry` type and add `matchSource`:

```ts
type MatchEntry = {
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

- [ ] **Step 5: Typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | tail -20
```

Expected: no new errors.

- [ ] **Step 6: Commit**

```bash
git add app/api/asset-folders/[id]/matches/route.ts components/poster-grid.tsx
git commit -m "feat: expose matchSource in matches API and MatchEntry type"
```

---

## Task 2: PosterCard + Grid callsite

**Skills:** `shadcn`

**Files:**
- Modify: `app/globals.css`
- Modify: `components/poster-card.tsx`
- Modify: `components/poster-grid.tsx`

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `superpowers:shadcn`

- [ ] **Step 2: Add brand color CSS variables to `app/globals.css`**

The shadcn rule prohibits raw hex colors — brand colors must be declared as CSS variables. Add to both `:root` and `.dark` blocks (brand colors are the same in both — they represent brand identity, not semantic state).

In the `:root` block, add before the closing `}`:
```css
--brand-plex: oklch(0.74 0.17 68);   /* Plex orange #E5A00D */
--brand-tmdb: oklch(0.72 0.14 218);  /* TMDB teal #01B4E4 */
```

In the `.dark` block, add before the closing `}`:
```css
--brand-plex: oklch(0.74 0.17 68);
--brand-tmdb: oklch(0.72 0.14 218);
```

Then use them in `poster-card.tsx` as `text-[var(--brand-plex)]` and `text-[var(--brand-tmdb)]`.

- [ ] **Step 3: Add react-icons import to `poster-card.tsx`**

At the top of `components/poster-card.tsx`, add after the lucide-react import line:

```ts
import { SiPlex, SiThemoviedatabase } from "react-icons/si"
```

The existing lucide-react import line is unchanged — `Unlink` and `Link` are both still needed.

- [ ] **Step 4: Update `PosterCardProps` type**

Replace the current `PosterCardProps` type with:

```ts
type PosterCardProps = {
  dirTitle: string       // used for: img alt, delete, match dialog key — never rendered
  displayTitle: string   // rendered in the <p> title element
  year: number | null
  isCollection: boolean
  matchSource?: "plex" | "tmdb-id" | "imdb-id" | "search" | "manual" | null  // regular posters
  plexMatched?: boolean   // collections only
  tmdbMatched?: boolean   // collections only
  thumbUrl: string
  cardWidth: number
  hasPoster: boolean
  isRefreshing?: boolean
  onDeleteFolder?: () => void
  onEditPoster?: () => void  // RETAINED — existing prop; the grid does NOT pass this (already the case today); the dropdown item is rendered disabled
  isMatchEligible?: boolean
  onInfoClick?: () => void
  onMatchClick?: () => void
  onCollectionMatchClick?: () => void
  onRefreshData?: () => void
}
```

- [ ] **Step 5: Update destructuring + derive `isMatched`**

Replace the `export function PosterCard({...})` destructuring to remove `isMatched` and `collectionMatchState`, and add the new props. Then add a derived `isMatched` const for the dropdown menu labels:

```ts
export function PosterCard({
  dirTitle, displayTitle, year,
  isCollection, matchSource, plexMatched, tmdbMatched,
  thumbUrl, cardWidth, hasPoster, isRefreshing,
  onDeleteFolder, onEditPoster,
  isMatchEligible, onInfoClick, onMatchClick, onCollectionMatchClick,
  onRefreshData,
}: PosterCardProps) {
  // Derived for dropdown menu labels only
  const isMatched = isCollection
    ? (plexMatched ?? false) || (tmdbMatched ?? false)
    : matchSource != null
```

Place the `isMatched` const immediately after the opening brace of the function body, before the existing `React.useState` calls.

- [ ] **Step 6: Replace the old unlink logic + rendering**

Remove the entire old unlink logic block:

```ts
let unlinkColor: string | null = null
let unlinkTooltip: string | null = null
if (isCollection) {
  if (collectionMatchState === "none") { unlinkColor = "text-destructive"; unlinkTooltip = "Unmatched" }
  else if (collectionMatchState === "partial") { unlinkColor = "text-warning"; unlinkTooltip = "Partially matched" }
} else if (!isMatched) {
  unlinkColor = "text-destructive"; unlinkTooltip = "Unmatched"
}
```

And replace the old icon rendering JSX:

```tsx
{unlinkColor && (
  <Tooltip>
    <TooltipTrigger asChild>
      <span className="flex shrink-0 items-center">
        <Unlink className={cn("size-3.5", unlinkColor)} aria-hidden="true" />
      </span>
    </TooltipTrigger>
    <TooltipContent>{unlinkTooltip}</TooltipContent>
  </Tooltip>
)}
```

with the new rendering:

```tsx
{isCollection ? (
  <>
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="flex shrink-0 items-center">
          {tmdbMatched
            ? <SiThemoviedatabase className="size-3.5 text-[var(--brand-tmdb)]" aria-hidden="true" />
            : <Unlink className="size-3.5 text-muted-foreground" aria-hidden="true" />
          }
        </span>
      </TooltipTrigger>
      <TooltipContent>{tmdbMatched ? "Matched via TMDB" : "No TMDB match"}</TooltipContent>
    </Tooltip>
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="flex shrink-0 items-center">
          {plexMatched
            ? <SiPlex className="size-3.5 text-[var(--brand-plex)]" aria-hidden="true" />
            : <Unlink className="size-3.5 text-muted-foreground" aria-hidden="true" />
          }
        </span>
      </TooltipTrigger>
      <TooltipContent>{plexMatched ? "Matched via Plex" : "No Plex match"}</TooltipContent>
    </Tooltip>
  </>
) : (
  <Tooltip>
    <TooltipTrigger asChild>
      <span className="flex shrink-0 items-center">
        {matchSource == null
          ? <Unlink className="size-3.5 text-destructive" aria-hidden="true" />
          : matchSource === "plex"
            ? <SiPlex className="size-3.5 text-[var(--brand-plex)]" aria-hidden="true" />
            : <SiThemoviedatabase className="size-3.5 text-[var(--brand-tmdb)]" aria-hidden="true" />
        }
      </span>
    </TooltipTrigger>
    <TooltipContent>
      {matchSource == null
        ? "Unmatched"
        : matchSource === "plex"
          ? "Matched via Plex"
          : "Matched via TMDB"
      }
    </TooltipContent>
  </Tooltip>
)}
```

This block goes in the metadata `<div className="flex items-center gap-1">` in place of the old icon block, keeping its position between the badge and the dropdown trigger.

- [ ] **Step 7: Update `poster-grid.tsx` — PosterCard callsite**

In `components/poster-grid.tsx`, replace the entire `<PosterCard ... />` element with:

```tsx
<PosterCard
  dirTitle={poster.dirTitle}
  displayTitle={poster.displayTitle}
  year={poster.year}
  isCollection={poster.isCollection}
  matchSource={poster.isCollection ? undefined : (matches[poster.dirTitle]?.matchSource ?? null)}
  plexMatched={poster.isCollection ? !!collectionMatches[poster.dirTitle]?.plexRatingKey : undefined}
  tmdbMatched={poster.isCollection ? !!collectionMatches[poster.dirTitle]?.tmdbId : undefined}
  thumbUrl={poster.thumbUrl}
  cardWidth={cardWidth}
  hasPoster={poster.hasPoster}
  isRefreshing={loadingTitles.has(poster.dirTitle)}
  onDeleteFolder={() => setPendingDelete(poster.dirTitle)}
  isMatchEligible={!poster.isCollection && (poster.isMatched || parseDirectoryTitle(poster.dirTitle).strategy !== "none")}
  onInfoClick={() => setInfoDialogTitle(poster.dirTitle)}
  onMatchClick={() => setMatchDialogTitle(poster.dirTitle)}
  onCollectionMatchClick={() => setCollectionMatchTitle(poster.dirTitle)}
  onRefreshData={() => refreshMutation.mutate({ title: poster.dirTitle })}
/>
```

Note: `poster.isMatched` in `isMatchEligible` reads from `PosterItem` (unchanged) — not from the removed card prop.

The `getCollectionMatchState` helper function in `poster-grid.tsx` is now unused — delete it.

- [ ] **Step 8: Typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | tail -20
```

Expected: no errors.

- [ ] **Step 9: Commit**

```bash
git add app/globals.css components/poster-card.tsx components/poster-grid.tsx
git commit -m "feat: replace match status icon with per-source brand icons (TMDB/Plex)"
```
