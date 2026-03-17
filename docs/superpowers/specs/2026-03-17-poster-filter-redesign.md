# Spec: Poster Filter Redesign

**Date:** 2026-03-17
**Status:** Draft

---

## Overview

Redesign the poster grid filtering system to support multiple independent filter dimensions with per-dimension mutual exclusivity, replacing the current single-select `PosterFilter` toggle group.

---

## Goals

- Add new filter dimensions: match status (Matched / Unmatched), type (Collection), and poster state (Has Poster / Missing).
- Filters across dimensions are ANDed (selecting Unmatched + Collection shows only unmatched collections).
- Within a dimension, only one value can be active at a time (mutual exclusivity; clicking the active button deactivates it).
- All filters and search can be cleared in one click via a Clear button.
- Toolbar remains a flat horizontal bar — no popover or dropdown needed — taking advantage of available horizontal space.
- Maintainable: adding a new filter dimension requires only adding a new state variable and a new ToggleGroup in the toolbar.

---

## Out of Scope

- URL-synced filter state (not in this change).
- Media type (Movie / TV) filter (not enough data currently surfaced per PosterItem; future addition).
- Saved/pinned filter presets.

---

## Data Model

`PosterItem` already carries all required fields — no API changes needed:

| Field | Used by |
|---|---|
| `isMatched: boolean` | matchFilter |
| `isCollection: boolean` | typeFilter |
| `hasPoster: boolean` | posterFilter |

---

## Hook: `hooks/use-poster-filters.ts`

### Types

```ts
export type SortKey      = "asc" | "desc" | "newest" | "oldest"  // unchanged
export type MatchFilter  = "matched" | "unmatched"
export type TypeFilter   = "collection"
export type PosterFilter = "has-poster" | "missing"
```

The old `PosterFilter = "all" | "has-poster" | "missing"` is deleted. `"all"` is replaced by `null` (no filter on that dimension).

### State

```ts
const [searchQuery,  setSearchQuery]  = useState("")
const [sortKey,      setSortKey]      = useState<SortKey>("asc")
const [matchFilter,  setMatchFilter]  = useState<MatchFilter | null>(null)
const [typeFilter,   setTypeFilter]   = useState<TypeFilter | null>(null)
const [posterFilter, setPosterFilter] = useState<PosterFilter | null>(null)
```

### Derived values

```ts
const isFiltered =
  !!searchQuery.trim() ||
  matchFilter !== null ||
  typeFilter  !== null ||
  posterFilter !== null

function clearFilters() {
  setSearchQuery("")
  setMatchFilter(null)
  setTypeFilter(null)
  setPosterFilter(null)
}
```

### Filter logic (useMemo)

Applied in sequence; all conditions are ANDed across dimensions:

1. Search: case-insensitive substring match on `displayTitle`.
2. matchFilter: `"matched"` → keep `p.isMatched`; `"unmatched"` → keep `!p.isMatched`.
3. typeFilter: `"collection"` → keep `p.isCollection`.
4. posterFilter: `"has-poster"` → keep `p.hasPoster`; `"missing"` → keep `!p.hasPoster`.
5. Sort: existing logic unchanged (`asc`, `desc`, `newest`, `oldest`).

### Return value

```ts
return {
  searchQuery, setSearchQuery,
  sortKey, setSortKey,
  matchFilter, setMatchFilter,
  typeFilter, setTypeFilter,
  posterFilter, setPosterFilter,
  clearFilters,
  isFiltered,
  displayPosters,
}
```

---

## Component: `components/poster-toolbar.tsx`

### Props changes

Removed: `posterFilter: PosterFilter`, `onFilterChange: (v: PosterFilter) => void`

Added:
```ts
matchFilter: MatchFilter | null
onMatchFilterChange: (v: MatchFilter | null) => void
typeFilter: TypeFilter | null
onTypeFilterChange: (v: TypeFilter | null) => void
posterFilter: PosterFilter | null
onPosterFilterChange: (v: PosterFilter | null) => void
isFiltered: boolean
onClearFilters: () => void
```

### Toolbar layout (left → right)

1. **Search input** — unchanged
2. **Sort dropdown** — unchanged
3. `Separator`
4. **Match ToggleGroup** (`type="single"`) — `Matched` (icon: `CircleCheck`) | `Unmatched` (icon: `CircleX`)
5. **Poster ToggleGroup** (`type="single"`) — `Has Poster` (icon: `ImageIcon`) | `Missing` (icon: `ImageOff`)
6. **Type ToggleGroup** (`type="single"`) — `Collection` (icon: `Library`)
7. **Clear button** — renders only when `isFiltered`; icon `X`, label "Clear"; calls `onClearFilters`; respects `disabled` prop
8. `Separator`
9. **Size ToggleGroup** — unchanged
10. **Count badge** — unchanged

All toggle items are icon-only with tooltip labels, using the existing `IconToggleItem` helper component already defined in `poster-toolbar.tsx`. Do not add text labels inline — keep consistent with the current size group pattern.

### ToggleGroup deselect behaviour

shadcn `ToggleGroup type="single"` fires `onValueChange("")` (empty string) when the active item is clicked again, and fires the value string otherwise. Handle this uniformly:

```tsx
onValueChange={(v) => setter(v ? v as MatchFilter : null)}
```

Passing `value={filter ?? ""}` ensures no item appears selected when the filter is null.

---

## Component: `components/poster-grid.tsx`

Destructure new returns from `usePosterFilters` and pass them to `PosterToolbar`. The only change is updated prop names and the additional ones. No filter logic lives in the grid.

---

## Files Changed

| File | Change |
|---|---|
| `hooks/use-poster-filters.ts` | Full rewrite — new types, new state, updated memo |
| `components/poster-toolbar.tsx` | Updated props, new ToggleGroups, Clear button |
| `components/poster-grid.tsx` | Updated props passed to PosterToolbar |

No new files. No API changes. No schema changes.
