# Poster Filter Redesign Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the single-select PosterFilter toggle with three independent, per-dimension filter groups (Match, Poster, Type) plus a Clear button, all ANDed across dimensions.

**Architecture:** Rewrite `usePosterFilters` to hold three nullable filter states (one per dimension). `PosterToolbar` receives separate props per dimension and renders three `ToggleGroup` components. `PosterGrid` wires the new hook returns to the new props.

**Tech Stack:** React, TypeScript, shadcn/ui ToggleGroup, lucide-react, Vitest + @testing-library/react

**Spec:** `docs/superpowers/specs/2026-03-17-poster-filter-redesign.md`

---

## File Structure

| File | Action | Notes |
|------|--------|-------|
| `vitest.config.ts` | Create | Vitest config with jsdom environment |
| `tsconfig.test.json` | Create | Extends root tsconfig, adds vitest/globals types |
| `vitest.setup.ts` | Create | @testing-library/jest-dom import |
| `hooks/use-poster-filters.ts` | Modify | Full rewrite — new types, new state, updated memo |
| `hooks/__tests__/use-poster-filters.test.ts` | Create | Unit tests for all filter combinations |
| `components/poster-toolbar.tsx` | Modify | New props, three ToggleGroups, Clear button |
| `components/poster-grid.tsx` | Modify | Wire new hook returns to new toolbar props |

---

### Task 1: Set up Vitest

**Skills:** none

**Files:**
- Create: `vitest.config.ts`
- Create: `vitest.setup.ts`
- Modify: `package.json` (scripts + devDependencies)

- [ ] **Step 1: Install dependencies**

```bash
npm install -D vitest @vitejs/plugin-react @testing-library/react @testing-library/user-event @testing-library/jest-dom jsdom
```

- [ ] **Step 2: Create `tsconfig.test.json`**

Do NOT modify `tsconfig.json` — adding `types` there would suppress `@types/node` and other auto-inclusions needed by Next.js. Instead create a separate tsconfig for tests:

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "types": ["vitest/globals"]
  }
}
```

This makes `describe`, `it`, `expect` etc. available to TypeScript in test files without explicit imports, while leaving the root tsconfig untouched.

- [ ] **Step 3: Create `vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config"
import react from "@vitejs/plugin-react"
import path from "path"

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    globals: true,
    typecheck: {
      tsconfig: "./tsconfig.test.json",
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
})
```

- [ ] **Step 4: Create `vitest.setup.ts`**

```ts
import "@testing-library/jest-dom"
```

- [ ] **Step 5: Add test script to `package.json`**

In the `"scripts"` section, add:

```json
"test": "vitest run",
"test:watch": "vitest"
```

- [ ] **Step 6: Verify setup works**

```bash
npm test
```

Expected: "No test files found" (no failures)

- [ ] **Step 7: Commit**

```bash
git add vitest.config.ts tsconfig.test.json vitest.setup.ts package.json package-lock.json
git commit -m "chore: add Vitest + testing-library setup"
```

---

### Task 2: Rewrite `usePosterFilters` hook

**Skills:** `tanstack-query`

**Files:**
- Modify: `hooks/use-poster-filters.ts`
- Create: `hooks/__tests__/use-poster-filters.test.ts`

- [ ] **Step 1: Write failing tests**

Create `hooks/__tests__/use-poster-filters.test.ts`:

```ts
import { renderHook, act } from "@testing-library/react"
import { usePosterFilters } from "../use-poster-filters"
import type { PosterItem } from "@/lib/posters"

const make = (overrides: Partial<PosterItem>): PosterItem => ({
  dirTitle: "Movie (2020)",
  displayTitle: "Movie",
  year: 2020,
  isMatched: false,
  isCollection: false,
  hasPoster: true,
  thumbUrl: "/thumb",
  modifiedAt: 1000,
  ...overrides,
})

const matched   = make({ displayTitle: "Matched",   isMatched: true,  isCollection: false, hasPoster: true  })
const unmatched = make({ displayTitle: "Unmatched",  isMatched: false, isCollection: false, hasPoster: true  })
const collection= make({ displayTitle: "Collection", isMatched: true,  isCollection: true,  hasPoster: true  })
const missing   = make({ displayTitle: "Missing",    isMatched: false, isCollection: false, hasPoster: false })

const all = [matched, unmatched, collection, missing]

describe("usePosterFilters", () => {
  it("returns all posters by default", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    expect(result.current.displayPosters).toHaveLength(4)
  })

  it("matchFilter=matched filters to matched only", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setMatchFilter("matched"))
    expect(result.current.displayPosters).toEqual(
      expect.arrayContaining([matched, collection])
    )
    expect(result.current.displayPosters).toHaveLength(2)
  })

  it("matchFilter=unmatched filters to unmatched only", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setMatchFilter("unmatched"))
    expect(result.current.displayPosters).toEqual(
      expect.arrayContaining([unmatched, missing])
    )
    expect(result.current.displayPosters).toHaveLength(2)
  })

  it("typeFilter=collection filters to collections only", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setTypeFilter("collection"))
    expect(result.current.displayPosters).toEqual([collection])
  })

  it("posterFilter=has-poster filters to items with poster", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setPosterFilter("has-poster"))
    expect(result.current.displayPosters).toHaveLength(3)
    expect(result.current.displayPosters).not.toContain(missing)
  })

  it("posterFilter=missing filters to items without poster", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setPosterFilter("missing"))
    expect(result.current.displayPosters).toEqual([missing])
  })

  it("ANDs across dimensions: unmatched + missing-poster = [missing]", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => {
      result.current.setMatchFilter("unmatched")
      result.current.setPosterFilter("missing")
    })
    // only 'missing' item is unmatched AND has no poster
    expect(result.current.displayPosters).toEqual([missing])
  })

  it("ANDs across dimensions: matched + collection = collection only", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => {
      result.current.setMatchFilter("matched")
      result.current.setTypeFilter("collection")
    })
    expect(result.current.displayPosters).toEqual([collection])
  })

  it("isFiltered is false by default", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    expect(result.current.isFiltered).toBe(false)
  })

  it("isFiltered is true when any filter is active", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setMatchFilter("matched"))
    expect(result.current.isFiltered).toBe(true)
  })

  it("clearFilters resets all state", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => {
      result.current.setSearchQuery("foo")
      result.current.setMatchFilter("matched")
      result.current.setTypeFilter("collection")
      result.current.setPosterFilter("has-poster")
    })
    act(() => result.current.clearFilters())
    expect(result.current.searchQuery).toBe("")
    expect(result.current.matchFilter).toBeNull()
    expect(result.current.typeFilter).toBeNull()
    expect(result.current.posterFilter).toBeNull()
    expect(result.current.isFiltered).toBe(false)
  })

  it("search filters by displayTitle (case-insensitive)", () => {
    const { result } = renderHook(() => usePosterFilters(all))
    act(() => result.current.setSearchQuery("coll"))
    expect(result.current.displayPosters).toEqual([collection])
  })
})
```

- [ ] **Step 2: Run tests to confirm they fail**

```bash
npm test
```

Expected: Multiple failures — `MatchFilter`, `TypeFilter`, `setMatchFilter` etc. do not exist yet.

- [ ] **Step 3: Rewrite `hooks/use-poster-filters.ts`**

```ts
"use client"

import * as React from "react"
import type { PosterItem } from "@/lib/posters"

export type SortKey      = "asc" | "desc" | "newest" | "oldest"
export type MatchFilter  = "matched" | "unmatched"
export type TypeFilter   = "collection"
export type PosterFilter = "has-poster" | "missing"

export function usePosterFilters(posters: PosterItem[]) {
  const [searchQuery,  setSearchQuery]  = React.useState("")
  const [sortKey,      setSortKey]      = React.useState<SortKey>("asc")
  const [matchFilter,  setMatchFilter]  = React.useState<MatchFilter | null>(null)
  const [typeFilter,   setTypeFilter]   = React.useState<TypeFilter | null>(null)
  const [posterFilter, setPosterFilter] = React.useState<PosterFilter | null>(null)

  const isFiltered =
    !!searchQuery.trim() ||
    matchFilter  !== null ||
    typeFilter   !== null ||
    posterFilter !== null

  function clearFilters() {
    setSearchQuery("")
    setMatchFilter(null)
    setTypeFilter(null)
    setPosterFilter(null)
  }

  const displayPosters = React.useMemo(() => {
    let result = posters
    const q = searchQuery.trim().toLowerCase()
    if (q)                              result = result.filter((p) => p.displayTitle.toLowerCase().includes(q))
    if (matchFilter === "matched")      result = result.filter((p) => p.isMatched)
    if (matchFilter === "unmatched")    result = result.filter((p) => !p.isMatched)
    if (typeFilter  === "collection")   result = result.filter((p) => p.isCollection)
    if (posterFilter === "has-poster")  result = result.filter((p) => p.hasPoster)
    if (posterFilter === "missing")     result = result.filter((p) => !p.hasPoster)
    return result.slice().sort((a, b) => {
      switch (sortKey) {
        case "asc":    return a.displayTitle.localeCompare(b.displayTitle)
        case "desc":   return b.displayTitle.localeCompare(a.displayTitle)
        case "newest": return b.modifiedAt - a.modifiedAt
        case "oldest": return a.modifiedAt - b.modifiedAt
      }
    })
  }, [posters, searchQuery, sortKey, matchFilter, typeFilter, posterFilter])

  return {
    searchQuery,  setSearchQuery,
    sortKey,      setSortKey,
    matchFilter,  setMatchFilter,
    typeFilter,   setTypeFilter,
    posterFilter, setPosterFilter,
    clearFilters,
    isFiltered,
    displayPosters,
  }
}
```

- [ ] **Step 4: Run tests — all must pass**

```bash
npm test
```

Expected: All 12 tests pass.

- [ ] **Step 5: Run typecheck**

```bash
npm run typecheck
```

Expected: Errors in `poster-toolbar.tsx` and `poster-grid.tsx` (they still reference old `PosterFilter` type — expected, fix in next tasks).

- [ ] **Step 6: Commit**

```bash
git add hooks/use-poster-filters.ts hooks/__tests__/use-poster-filters.test.ts
git commit -m "feat: rewrite usePosterFilters with per-dimension filter state"
```

---

### Task 3: Update `PosterToolbar` component

**Skills:** `shadcn`, `frontend-design`

**Files:**
- Modify: `components/poster-toolbar.tsx`

- [ ] **Step 1: Update imports**

Add `CircleCheck, CircleX, Library, X` to the lucide-react import line. The existing line already imports `Image as ImageIcon` and `ImageOff` — do NOT add a bare `ImageIcon` import, that would create a duplicate binding. The updated import should look like:

```ts
import {
  Search, ChevronDown,
  ArrowUpAZ, ArrowDownAZ, ArrowDown10, ArrowUp01,
  CircleCheck, CircleX, Library, X,
  LayoutList, Image as ImageIcon, ImageOff,
  Grid3x3, LayoutGrid, Columns2,
} from "lucide-react"
```

(`LayoutList` was used for the old `all` filter item which is being removed. Remove it from the import unless it's used elsewhere in the file — do a quick search before deleting.)

Update the type import from `use-poster-filters`:
```ts
import type { SortKey, MatchFilter, TypeFilter, PosterFilter } from "@/hooks/use-poster-filters"
```

- [ ] **Step 2: Replace `PosterToolbarProps`**

Replace the entire `type PosterToolbarProps` block with:

```ts
type PosterToolbarProps = {
  searchQuery: string
  onSearchChange: (value: string) => void
  sortKey: SortKey
  onSortChange: (value: SortKey) => void
  matchFilter: MatchFilter | null
  onMatchFilterChange: (value: MatchFilter | null) => void
  typeFilter: TypeFilter | null
  onTypeFilterChange: (value: TypeFilter | null) => void
  posterFilter: PosterFilter | null
  onPosterFilterChange: (value: PosterFilter | null) => void
  isFiltered: boolean
  onClearFilters: () => void
  cardSize: CardSize
  onSizeChange: (value: CardSize) => void
  total: number
  displayed: number
  disabled?: boolean
}
```

- [ ] **Step 3: Update function signature destructuring**

Replace the old destructured props in `export function PosterToolbar(...)` with the new ones:

```ts
export function PosterToolbar({
  searchQuery, onSearchChange,
  sortKey, onSortChange,
  matchFilter, onMatchFilterChange,
  typeFilter, onTypeFilterChange,
  posterFilter, onPosterFilterChange,
  isFiltered, onClearFilters,
  cardSize, onSizeChange,
  total, displayed,
  disabled = false,
}: PosterToolbarProps) {
```

- [ ] **Step 4: Replace the filter ToggleGroup section**

Remove the old single `ToggleGroup` for poster filter (the one with `all`, `has-poster`, `missing`) and replace with three groups plus a Clear button. Insert between the sort separator and the size separator:

```tsx
<Separator orientation="vertical" className="h-6" />

{/* Match filter */}
<ToggleGroup
  type="single"
  value={matchFilter ?? ""}
  onValueChange={(v) => onMatchFilterChange(v ? v as MatchFilter : null)}
  aria-label="Filter by match status"
  disabled={disabled}
>
  <IconToggleItem value="matched" label="Matched"><CircleCheck /></IconToggleItem>
  <IconToggleItem value="unmatched" label="Unmatched"><CircleX /></IconToggleItem>
</ToggleGroup>

{/* Poster state filter */}
<ToggleGroup
  type="single"
  value={posterFilter ?? ""}
  onValueChange={(v) => onPosterFilterChange(v ? v as PosterFilter : null)}
  aria-label="Filter by poster state"
  disabled={disabled}
>
  <IconToggleItem value="has-poster" label="Has poster"><ImageIcon /></IconToggleItem>
  <IconToggleItem value="missing" label="Missing poster"><ImageOff /></IconToggleItem>
</ToggleGroup>

{/* Type filter */}
<ToggleGroup
  type="single"
  value={typeFilter ?? ""}
  onValueChange={(v) => onTypeFilterChange(v ? v as TypeFilter : null)}
  aria-label="Filter by type"
  disabled={disabled}
>
  <IconToggleItem value="collection" label="Collection"><Library /></IconToggleItem>
</ToggleGroup>

{isFiltered && (
  <Button
    variant="ghost"
    size="sm"
    onClick={onClearFilters}
    disabled={disabled}
    aria-label="Clear all filters"
  >
    <X data-icon="inline-start" />
    Clear
  </Button>
)}
```

- [ ] **Step 5: Run typecheck**

```bash
npm run typecheck
```

Expected: Errors only in `poster-grid.tsx` (still passing old props). The toolbar itself should be clean.

- [ ] **Step 6: Commit**

```bash
git add components/poster-toolbar.tsx
git commit -m "feat: update PosterToolbar with per-dimension filter ToggleGroups"
```

---

### Task 4: Wire `PosterGrid` to new hook returns

**Skills:** `tanstack-query`

**Files:**
- Modify: `components/poster-grid.tsx`

- [ ] **Step 1: Update `usePosterFilters` destructuring**

In `poster-grid.tsx`, find the `usePosterFilters` destructure block and replace it:

```ts
const {
  searchQuery,  setSearchQuery,
  sortKey,      setSortKey,
  matchFilter,  setMatchFilter,
  typeFilter,   setTypeFilter,
  posterFilter, setPosterFilter,
  clearFilters,
  isFiltered,
  displayPosters,
} = usePosterFilters(posters)
```

- [ ] **Step 2: Update `PosterToolbar` props**

Find the `<PosterToolbar ... />` JSX and replace it:

```tsx
<PosterToolbar
  searchQuery={searchQuery}
  onSearchChange={setSearchQuery}
  sortKey={sortKey}
  onSortChange={setSortKey}
  matchFilter={matchFilter}
  onMatchFilterChange={setMatchFilter}
  typeFilter={typeFilter}
  onTypeFilterChange={setTypeFilter}
  posterFilter={posterFilter}
  onPosterFilterChange={setPosterFilter}
  isFiltered={isFiltered}
  onClearFilters={clearFilters}
  cardSize={cardSize}
  onSizeChange={setCardSize}
  total={posters.length}
  displayed={displayPosters.length}
  disabled={isLoading || isError || posters.length === 0}
/>
```

- [ ] **Step 3: Run typecheck — must be clean**

```bash
npm run typecheck
```

Expected: 0 errors.

- [ ] **Step 4: Run lint**

```bash
npm run lint
```

Expected: 0 errors.

- [ ] **Step 5: Run tests**

```bash
npm test
```

Expected: All tests pass.

- [ ] **Step 6: Manual smoke test**

Start dev server and verify:
```bash
npm run dev
```

- Open a folder with posters.
- Confirm three ToggleGroups appear: Match (CircleCheck/CircleX), Poster state (ImageIcon/ImageOff), Type (Library icon).
- Click Matched — grid narrows to matched items only.
- Click Collection — grid narrows further to matched collections only.
- Click Matched again — deselects (grid shows all collections).
- Click Unmatched — shows unmatched collections.
- Clear button appears when any filter active, disappears when cleared.
- Clicking Clear resets all filters and search.

- [ ] **Step 7: Commit**

```bash
git add components/poster-grid.tsx
git commit -m "feat: wire PosterGrid to new per-dimension filter hook returns"
```
