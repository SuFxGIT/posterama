# Poster Grid Matched Title Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enrich the `/posters` endpoint with a server-side DB join so each poster card displays the TMDB title and year when matched, and a raw folder title with an "Unmatched" badge when not.

**Architecture:** Single enrichment point — the `/posters` API route joins `posterMatches` → `mediaItems` and returns `dirTitle`, `displayTitle`, `year`, `isMatched` per item. The four client files consume the enriched `PosterItem` shape with minimal changes. No new routes, no migrations, no new tables.

**Tech Stack:** Next.js App Router, Drizzle ORM (better-sqlite3), TanStack Query v5, shadcn/ui (radix-lyra preset), TypeScript strict

**Spec:** `docs/superpowers/specs/2026-03-16-poster-grid-matched-title-design.md`

---

## Chunk 1: All tasks

### Task 1: Update `PosterItem` type

**Skills:** `none`

**Files:**
- Modify: `lib/posters.ts`

- [ ] **Step 1: Replace the `PosterItem` type** with the enriched shape. Open `lib/posters.ts` and replace the existing `PosterItem` export:

```ts
export type PosterItem = {
  dirTitle: string        // raw filesystem dir name — key for mutations, thumb URL, match lookups
  displayTitle: string    // TMDB title if matched; folder title stripped of year suffix if not
  year: number | null     // TMDB year if matched; year from folder name if parseable; null otherwise
  isMatched: boolean      // true → matched in DB; false → show Unmatched badge
  thumbUrl: string
  hasPoster: boolean
  modifiedAt: number
}
```

- [ ] **Step 2: Run typecheck — confirm downstream failures**

```bash
npm run typecheck 2>&1 | head -60
```

Expected: TypeScript errors in `poster-card.tsx`, `poster-grid.tsx`, `hooks/use-poster-filters.ts`, and `app/api/asset-folders/[id]/posters/route.ts` — all referencing `.title` on `PosterItem`. This is expected and intentional.

- [ ] **Step 3: Commit**

```bash
git add lib/posters.ts
git commit -m "chore: update PosterItem type for enriched poster data"
```

---

### Task 2: Enrich `/posters` API endpoint

**Skills:** `drizzle-orm`, `nextjs-app-router-fundamentals`

**Files:**
- Modify: `app/api/asset-folders/[id]/posters/route.ts`

- [ ] **Step 1: Load skills** — Read the `drizzle-orm` and `nextjs-app-router-fundamentals` skills in full before proceeding.

- [ ] **Step 2: Update imports** _(nextjs-app-router-fundamentals)_ — the file already imports `getAssetFolderById` from `@/lib/db`. Merge `db` into that line and add the three new imports separately:

  Replace:
  ```ts
  import { getAssetFolderById } from "@/lib/db"
  ```
  with:
  ```ts
  import { db, getAssetFolderById } from "@/lib/db"
  ```

  Then add after the existing imports:
  ```ts
  import { and, eq } from "drizzle-orm"
  import { mediaItems, posterMatches } from "@/lib/schema"
  import { parseDirectoryTitle } from "@/lib/utils"
  ```

- [ ] **Step 3: Add DB join after the `readdirSync` call** _(drizzle-orm)_ — insert the following block after `const entries = readdirSync(folder.path, { withFileTypes: true })` and before the `.filter().map()` chain:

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

const matchMap = new Map(matchRows.map((r) => [r.dirTitle, r]))
```

- [ ] **Step 4: Replace the `.map()` body** _(drizzle-orm, nextjs-app-router-fundamentals)_ — the old map returned `{ title, thumbUrl, hasPoster, modifiedAt }`. Replace the **entire map callback body** (everything between the opening `{` and closing `}` of `.map((e) => { ... })`) with:

```ts
const posterFile = POSTER_FILENAMES.find((name) =>
  existsSync(join(folder.path, e.name, name))
)
const mtime = posterFile
  ? statSync(join(folder.path, e.name, posterFile)).mtimeMs
  : statSync(join(folder.path, e.name)).mtimeMs

const match = matchMap.get(e.name)
let displayTitle: string
let year: number | null

if (match) {
  displayTitle = match.mediaTitle
  year = match.year
} else {
  const parsed = parseDirectoryTitle(e.name)
  if (parsed.strategy === "search") {
    displayTitle = parsed.title
    year = parsed.year
  } else {
    displayTitle = e.name
    year = null
  }
}

return {
  dirTitle: e.name,
  displayTitle,
  year,
  isMatched: match != null,
  thumbUrl: `/api/asset-folders/${id}/thumb/${encodeURIComponent(e.name)}?v=${mtime}`,
  hasPoster: !!posterFile,
  modifiedAt: mtime,
} satisfies PosterItem
```

- [ ] **Step 5: Update the trailing sort** — change `a.title.localeCompare(b.title)` to `a.dirTitle.localeCompare(b.dirTitle)`.

- [ ] **Step 6: Run typecheck — confirm this file passes**

```bash
npm run typecheck 2>&1 | grep "posters/route"
```

Expected: no errors for this file.

- [ ] **Step 7: Commit**

```bash
git add "app/api/asset-folders/[id]/posters/route.ts"
git commit -m "feat: enrich /posters endpoint with TMDB match data (DB join)"
```

---

### Task 3: Update `poster-card.tsx`

**Skills:** `shadcn`

**Files:**
- Modify: `components/poster-card.tsx`

- [ ] **Step 1: Load skills** — Read the `shadcn` skill in full before proceeding.

- [ ] **Step 2: Check Badge docs** _(shadcn)_ — the shadcn skill requires checking component docs before modifying usage. Run:

```bash
npx shadcn@latest docs badge
```

Fetch the returned URL(s) to confirm the available variants (`secondary`, `outline`, `destructive`) are valid for this preset before writing any badge code.

- [ ] **Step 3: Delete `parsePosterTitle`** — remove the `YEAR_RE` constant and the `parsePosterTitle` function entirely. They have no other callers.

- [ ] **Step 4: Replace props type** _(shadcn)_ — change `PosterCardProps` from:

```ts
type PosterCardProps = {
  title: string
  thumbUrl: string
  cardWidth: number
  hasPoster: boolean
  onDeleteFolder?: () => void
  onEditPoster?: () => void
  isMatchEligible?: boolean  // false or undefined → no indicator shown
  isMatched?: boolean        // true → Link icon; false → Unlink icon
  onMatchClick?: () => void  // opens match dialog
}
```

to:

```ts
type PosterCardProps = {
  dirTitle: string       // used for: img alt, delete, match dialog key — never rendered
  displayTitle: string   // rendered in the <p> title element
  year: number | null
  isMatched: boolean     // controls both badge and the link/unlink icon
  thumbUrl: string
  cardWidth: number
  hasPoster: boolean
  onDeleteFolder?: () => void
  onEditPoster?: () => void
  isMatchEligible?: boolean
  onMatchClick?: () => void
}
```

- [ ] **Step 5: Update the destructured parameter list** _(shadcn)_ — update the function signature. Replace:

```tsx
export function PosterCard({
  title, thumbUrl, cardWidth, hasPoster,
  onDeleteFolder, onEditPoster,
  isMatchEligible, isMatched, onMatchClick,
}: PosterCardProps) {
```

with:

```tsx
export function PosterCard({
  dirTitle, displayTitle, year, isMatched,
  thumbUrl, cardWidth, hasPoster,
  onDeleteFolder, onEditPoster,
  isMatchEligible, onMatchClick,
}: PosterCardProps) {
```

- [ ] **Step 6: Remove the `parsePosterTitle` call** — delete the line `const { displayTitle, year } = parsePosterTitle(title)`.

- [ ] **Step 7: Update `alt` attribute** — change `alt={title}` to `alt={dirTitle}`.

- [ ] **Step 8: Replace badge logic** _(shadcn)_ — find the existing badge block:

```tsx
{year ? (
  <Badge variant="secondary">{year}</Badge>
) : (
  <Badge variant="outline">Collection</Badge>
)}
```

Replace it with:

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

- [ ] **Step 9: Run typecheck — confirm this file passes**

```bash
npm run typecheck 2>&1 | grep "poster-card"
```

Expected: no errors for this file (the caller `poster-grid.tsx` will still have errors — that is fine at this point).

- [ ] **Step 10: Commit**

```bash
git add components/poster-card.tsx
git commit -m "feat: update poster card to accept enriched dirTitle/displayTitle/year/isMatched props"
```

---

### Task 4: Update `hooks/use-poster-filters.ts`

**Skills:** `none`

**Files:**
- Modify: `hooks/use-poster-filters.ts`

- [ ] **Step 1: Update the search filter** — change `p.title.toLowerCase().includes(q)` to:

```ts
p.displayTitle.toLowerCase().includes(q)
```

- [ ] **Step 2: Update the `asc` and `desc` sort cases** — change both `a.title.localeCompare(b.title)` and `b.title.localeCompare(a.title)` to use `displayTitle`:

```ts
case "asc":  return a.displayTitle.localeCompare(b.displayTitle)
case "desc": return b.displayTitle.localeCompare(a.displayTitle)
```

- [ ] **Step 3: Run typecheck — confirm this file passes**

```bash
npm run typecheck 2>&1 | grep "poster-filters"
```

Expected: no errors for this file.

- [ ] **Step 4: Commit**

```bash
git add hooks/use-poster-filters.ts
git commit -m "chore: update poster filters to search/sort on displayTitle"
```

---

### Task 5: Update `poster-grid.tsx`

**Skills:** `tanstack-query`, `shadcn`

**Files:**
- Modify: `components/poster-grid.tsx`

- [ ] **Step 1: Load skills** — Read the `tanstack-query` and `shadcn` skills in full before proceeding.

- [ ] **Step 2: Update the `PosterCard` call site** _(shadcn, tanstack-query)_ — in the virtualizer render loop, replace:

```tsx
<PosterCard
  title={poster.title}
  thumbUrl={poster.thumbUrl}
  cardWidth={cardWidth}
  hasPoster={poster.hasPoster}
  onDeleteFolder={() => setPendingDelete(poster.title)}
  isMatchEligible={parseDirectoryTitle(poster.title).strategy !== "none" || (poster.title in matches)}
  isMatched={poster.title in matches}
  onMatchClick={() => setMatchDialogTitle(poster.title)}
/>
```

with:

```tsx
<PosterCard
  dirTitle={poster.dirTitle}
  displayTitle={poster.displayTitle}
  year={poster.year}
  isMatched={poster.isMatched}
  thumbUrl={poster.thumbUrl}
  cardWidth={cardWidth}
  hasPoster={poster.hasPoster}
  onDeleteFolder={() => setPendingDelete(poster.dirTitle)}
  isMatchEligible={poster.isMatched || parseDirectoryTitle(poster.dirTitle).strategy !== "none"}
  onMatchClick={() => setMatchDialogTitle(poster.dirTitle)}
/>
```

Note: `isMatched` on `PosterCard` now comes from `poster.isMatched` (the DB-enriched field) — the `poster.title in matches` expression is removed.

- [ ] **Step 3: Verify the `MatchDialog` call site** _(shadcn)_ — the existing `<MatchDialog>` block uses `matchDialogTitle` as `dirTitle` and `parsedTitle`. Confirm it is already correct (no change needed): `dirTitle={matchDialogTitle}` and `parsedTitle={parseDirectoryTitle(matchDialogTitle)}`. Both are raw dir-name strings and remain valid with the rename.

- [ ] **Step 4: Run full typecheck**

```bash
npm run typecheck
```

Expected: zero errors across the entire project.

- [ ] **Step 5: Run lint**

```bash
npm run lint
```

Expected: no new lint errors.

- [ ] **Step 6: Commit**

```bash
git add components/poster-grid.tsx
git commit -m "feat: wire enriched PosterItem fields through poster grid"
```

---

### Task 6: Manual verification

**Skills:** `none`

- [ ] **Step 1: Start dev server**

```bash
npm run dev
```

- [ ] **Step 2: Open an asset folder with matched posters** at `http://localhost:5174`

  Expected:
  - Cards with DB matches show the **TMDB title** (not folder dir name) and the year badge (secondary)
  - Cards matched but with `year = null` show "Collection" badge (outline)

- [ ] **Step 3: Verify unmatched posters**

  Expected:
  - Unmatched cards show the folder name with year suffix stripped when parseable (e.g. "Dune" not "Dune (2021)")
  - Red "Unmatched" badge (destructive) instead of a year/Collection badge

- [ ] **Step 4: Test search bar**

  Type part of a TMDB title. Expected: results filter by TMDB title, not folder name.

- [ ] **Step 5: Test match dialog still works**

  Click the match icon on any eligible card. Expected: dialog opens with the correct `parsedTitle` and `currentMatch` pre-populated.

- [ ] **Step 6: Final commit (if any fixups)**

```bash
git add -p
git commit -m "fix: poster grid matched title fixups"
```
