# Dialog Search Refactor Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract shared search primitives (`SelectedBadge`, `SearchResultList<T>`) into `components/dialog-search.tsx`, fix all shadcn/style violations in `match-dialog.tsx`, and wire both dialogs to use the shared components.

**Architecture:** A single shared file holds the two reusable dialog sub-components. `collection-match-dialog.tsx` removes its local definitions and imports from the shared file. `match-dialog.tsx` adopts the shared `SearchResultList`, switches to the `useDebounce` hook, and has its shadcn violations corrected.

**Tech Stack:** React 19, TypeScript 5 strict, shadcn/ui radix-lyra, Tailwind v4, lucide-react.

---

## File Map

| File | Action | Responsibility |
|------|--------|----------------|
| `components/dialog-search.tsx` | **Create** | `SelectedBadge`, `SearchResultList<T>` |
| `components/collection-match-dialog.tsx` | **Modify** | Remove local primitives; import from shared file |
| `components/match-dialog.tsx` | **Modify** | Fix all violations; adopt shared components and hook |

---

### Task 1: Create `components/dialog-search.tsx`

**Skills:** `shadcn`

**Files:**
- Create: `components/dialog-search.tsx`

- [ ] **Step 1: Load skills**

Read the shadcn skill in full before proceeding:
- `.claude/skills/shadcn` (full directory)

- [ ] **Step 2: Create the shared primitives file**

Create `components/dialog-search.tsx` with the content below.

Key design decisions:
- `SearchResultList<T>` accepts either `renderItem` (custom item renderer — used by `match-dialog.tsx`) **or** `getLabel` + `getDescription` + `onSelect` (default button rows — used by `collection-match-dialog.tsx`).
- No `max-h` or `overflow` on the outer div — callers control their own scroll containers.
- `emptyText` defaults to `"No results"` but can be overridden (match-dialog uses `"No results found — try adjusting your search"`).
- `isFetching` renders a single `Skeleton` row (sufficient for collection dialog); match-dialog renders its own loading skeleton outside and passes `isFetching={false}`.

```tsx
"use client"

import * as React from "react"
import { X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

// ─── SelectedBadge ────────────────────────────────────────────────────────────

export function SelectedBadge({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <div className="flex items-center gap-2">
      <Badge variant="secondary" className="flex-1 truncate">
        {label}
      </Badge>
      <Button
        variant="ghost"
        size="icon"
        className="size-6 shrink-0"
        onClick={onRemove}
        aria-label="Remove link"
      >
        <X />
      </Button>
    </div>
  )
}

// ─── SearchResultList ─────────────────────────────────────────────────────────

type SearchResultListBaseProps<T> = {
  show: boolean
  isFetching: boolean
  results: T[] | undefined
  getKey: (item: T) => string | number
  emptyText?: string
  className?: string
}

type SearchResultListWithRenderProps<T> = SearchResultListBaseProps<T> & {
  renderItem: (item: T) => React.ReactNode
  getLabel?: never
  getDescription?: never
  onSelect?: never
}

type SearchResultListWithLabelProps<T> = SearchResultListBaseProps<T> & {
  renderItem?: never
  getLabel: (item: T) => string
  getDescription?: (item: T) => string | null | undefined
  onSelect: (item: T) => void
}

export type SearchResultListProps<T> =
  | SearchResultListWithRenderProps<T>
  | SearchResultListWithLabelProps<T>

export function SearchResultList<T>({
  show,
  isFetching,
  results,
  getKey,
  emptyText = "No results",
  className,
  ...rest
}: SearchResultListProps<T>) {
  if (!show) return null
  return (
    <div className={cn("flex flex-col gap-0.5", className)}>
      {isFetching && <Skeleton className="h-8 w-full" />}
      {!isFetching && results?.length === 0 && (
        <p className="px-2 py-1.5 text-sm text-muted-foreground">{emptyText}</p>
      )}
      {"renderItem" in rest && rest.renderItem
        ? results?.map((item) => (
            <React.Fragment key={getKey(item)}>{rest.renderItem(item)}</React.Fragment>
          ))
        : results?.map((item) => {
            const desc = (rest as SearchResultListWithLabelProps<T>).getDescription?.(item)
            return (
              <Button
                key={getKey(item)}
                variant="ghost"
                className="h-auto justify-start py-1.5"
                onClick={() => (rest as SearchResultListWithLabelProps<T>).onSelect(item)}
              >
                <div className="flex flex-col items-start">
                  <span className="text-sm">
                    {(rest as SearchResultListWithLabelProps<T>).getLabel(item)}
                  </span>
                  {desc && (
                    <span className="max-w-xs truncate text-xs text-muted-foreground">{desc}</span>
                  )}
                </div>
              </Button>
            )
          })}
    </div>
  )
}
```

- [ ] **Step 3: Verify TypeScript**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | head -40
```

Expected: no errors related to `dialog-search.tsx`.

- [ ] **Step 4: Commit**

```bash
git add components/dialog-search.tsx
git commit -m "feat: extract SelectedBadge and SearchResultList to shared dialog-search primitives"
```

---

### Task 2: Update `collection-match-dialog.tsx`

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Modify: `components/collection-match-dialog.tsx`

- [ ] **Step 1: Load skills**

Read the shadcn and tanstack-query skills in full before proceeding.

- [ ] **Step 2: Remove local `SelectedBadge` and `SearchResultList` definitions**

In `components/collection-match-dialog.tsx`, delete lines 44–109 (the `SelectedBadge` component, `SearchResultListProps` type, and `SearchResultList` component).

- [ ] **Step 3: Update imports**

Replace the existing import block at the top with:

```tsx
"use client"

import * as React from "react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { SelectedBadge, SearchResultList } from "@/components/dialog-search"
import { useDebounce } from "@/hooks/use-debounce"
```

Note: `Badge`, `Skeleton` imports are removed (no longer used locally). `useDebounce` import is confirmed already present — verify it is, or add it.

- [ ] **Step 4: Update `SearchResultList` call sites to add `className`**

Both `SearchResultList` usages in the collection dialog need `className="max-h-48 overflow-y-auto"` since the container class is no longer inside the component:

Plex results:
```tsx
<SearchResultList
  show={debouncedPlexQuery.length >= 2}
  isFetching={plexFetching}
  results={plexResults}
  getKey={(r) => r.ratingKey}
  getLabel={(r) => r.title}
  getDescription={(r) => r.summary}
  onSelect={(r) => {
    setSelectedPlex({ ratingKey: r.ratingKey, title: r.title })
    setPlexQuery("")
  }}
  className="max-h-48 overflow-y-auto"
/>
```

TMDB results:
```tsx
<SearchResultList
  show={debouncedTmdbQuery.length >= 2}
  isFetching={tmdbFetching}
  results={tmdbResults}
  getKey={(r) => r.tmdbId}
  getLabel={(r) => r.title}
  onSelect={(r) => {
    setSelectedTmdb({ tmdbId: r.tmdbId, title: r.title, posterPath: r.posterPath })
    setTmdbQuery("")
  }}
  className="max-h-48 overflow-y-auto"
/>
```

- [ ] **Step 5: Verify TypeScript and runtime**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | head -40
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add components/collection-match-dialog.tsx
git commit -m "refactor: collection-match-dialog imports shared SelectedBadge and SearchResultList"
```

---

### Task 3: Refactor `match-dialog.tsx`

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Modify: `components/match-dialog.tsx`

This task fixes four classes of issues and adopts the shared components:

| Issue | Fix |
|-------|-----|
| Inline debounce `useEffect` | Replace with `useDebounce` hook |
| `space-y-2` (×3) | Replace with `flex flex-col gap-2` |
| `space-y-1` (×1) | Replace with `flex flex-col gap-1` |
| Raw `<button>` in `ResultRow` | Replace with shadcn `Button variant="ghost"` |
| Button groups with no `DialogFooter` | Wrap matched + auto-confirm button groups in `DialogFooter` |
| Inline search result mapping | Replace with `SearchResultList` using `renderItem` |

- [ ] **Step 1: Load skills**

Read the shadcn and tanstack-query skills in full before proceeding.

- [ ] **Step 2: Update imports**

Replace the full import block at lines 1–16 with:

```tsx
"use client"

import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { ImageOff } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { SearchResultList } from "@/components/dialog-search"
import { useDebounce } from "@/hooks/use-debounce"
import type { ParsedTitle } from "@/lib/utils"
```

- [ ] **Step 3: Replace inline debounce state + effect with hook**

Remove these two lines in the `MatchDialog` component body:
```tsx
const [debouncedInput, setDebouncedInput] = React.useState(searchInput)
```
and the effect:
```tsx
React.useEffect(() => {
  const id = setTimeout(() => setDebouncedInput(searchInput), 250)
  return () => clearTimeout(id)
}, [searchInput])
```

Add after `const [userHasEdited, setUserHasEdited] = React.useState(false)`:
```tsx
const debouncedInput = useDebounce(searchInput, 250)
```

Also remove `setDebouncedInput(initial)` from the open-reset `useEffect` (it no longer exists):
```tsx
// Before (remove setDebouncedInput line):
React.useEffect(() => {
  if (!open) return
  setMode(initialMode())
  const initial = parsedTitle.strategy === "search" ? parsedTitle.title : ""
  setSearchInput(initial)
  setDebouncedInput(initial)   // ← remove this line
  setUserHasEdited(false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [open])
```

After edit:
```tsx
React.useEffect(() => {
  if (!open) return
  setMode(initialMode())
  const initial = parsedTitle.strategy === "search" ? parsedTitle.title : ""
  setSearchInput(initial)
  setUserHasEdited(false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [open])
```

- [ ] **Step 4: Fix `ResultRow` — replace raw `<button>` with shadcn `Button`**

Replace the entire `ResultRow` component (lines 123–148) with:

```tsx
function ResultRow({
  result,
  onSelect,
  disabled,
}: {
  result: TmdbResult
  onSelect: () => void
  disabled: boolean
}) {
  return (
    <Button
      variant="ghost"
      className="h-auto w-full justify-start p-2"
      onClick={onSelect}
      disabled={disabled}
    >
      <PosterThumb posterPath={result.posterPath} title={result.title} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{result.title}</p>
        <p className="text-xs text-muted-foreground">
          {result.year ?? "Unknown year"} · ★ {result.voteAverage.toFixed(1)}
        </p>
      </div>
    </Button>
  )
}
```

- [ ] **Step 5: Fix `space-y-*` violations and add `DialogFooter`**

**Auto-confirm skeleton** — fix `space-y-2`:
```tsx
// Before:
<div className="flex-1 space-y-2">
  <Skeleton className="h-4 w-3/4" />
  <Skeleton className="h-3 w-1/2" />
</div>

// After:
<div className="flex flex-1 flex-col gap-2">
  <Skeleton className="h-4 w-3/4" />
  <Skeleton className="h-3 w-1/2" />
</div>
```

**Matched mode** — replace `<div className="flex justify-end gap-2">` with `<DialogFooter>`:
```tsx
// Before:
<div className="flex justify-end gap-2">
  <Button
    variant="ghost"
    size="sm"
    onClick={() => unmatchMutation.mutate()}
    disabled={isPending}
  >
    Remove match
  </Button>
  <Button
    variant="outline"
    size="sm"
    onClick={() => setMode("search")}
    disabled={isPending}
  >
    Change match
  </Button>
</div>

// After:
<DialogFooter>
  <Button
    variant="ghost"
    size="sm"
    onClick={() => unmatchMutation.mutate()}
    disabled={isPending}
  >
    Remove match
  </Button>
  <Button
    variant="outline"
    size="sm"
    onClick={() => setMode("search")}
    disabled={isPending}
  >
    Change match
  </Button>
</DialogFooter>
```

**Auto-confirm mode** — replace `<div className="flex justify-end gap-2">` with `<DialogFooter>`:
```tsx
// Before:
<div className="flex justify-end gap-2">
  <Button
    variant="ghost"
    size="sm"
    onClick={() => setMode("search")}
    disabled={isPending || isAutoConfirmLoading}
  >
    Search instead
  </Button>
  <Button
    size="sm"
    onClick={() => autoConfirmResult && matchMutation.mutate(autoConfirmResult)}
    disabled={isPending || !autoConfirmResult || isAutoConfirmLoading}
  >
    {matchMutation.isPending ? "Saving…" : "Confirm match"}
  </Button>
</div>

// After:
<DialogFooter>
  <Button
    variant="ghost"
    size="sm"
    onClick={() => setMode("search")}
    disabled={isPending || isAutoConfirmLoading}
  >
    Search instead
  </Button>
  <Button
    size="sm"
    onClick={() => autoConfirmResult && matchMutation.mutate(autoConfirmResult)}
    disabled={isPending || !autoConfirmResult || isAutoConfirmLoading}
  >
    {matchMutation.isPending ? "Saving…" : "Confirm match"}
  </Button>
</DialogFooter>
```

**Search loading skeletons** — fix `space-y-1` and `space-y-2`:
```tsx
// Before:
<div className="space-y-1 p-1">
  {[...Array(3)].map((_, i) => (
    <div key={i} className="flex items-center gap-3 p-2">
      <Skeleton className="h-20 w-[53px] shrink-0 rounded" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    </div>
  ))}
</div>

// After:
<div className="flex flex-col gap-1 p-1">
  {[...Array(3)].map((_, i) => (
    <div key={i} className="flex items-center gap-3 p-2">
      <Skeleton className="h-20 w-[53px] shrink-0 rounded" />
      <div className="flex flex-1 flex-col gap-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    </div>
  ))}
</div>
```

- [ ] **Step 6: Replace inline search results with `SearchResultList`**

In the search mode JSX, replace the inline `{searchQuery.data?.map(...)}` block and the empty-state paragraph with `SearchResultList`. The custom loading skeleton stays external (before `SearchResultList`). The overall search section becomes:

```tsx
{/* ── Search flow ─────────────────────────────────────────── */}
{mode === "search" && (
  <div className="flex flex-col gap-3">
    <Input
      value={searchInput}
      onChange={(e) => {
        setSearchInput(e.target.value)
        setUserHasEdited(true)
      }}
      placeholder="Search TMDB…"
      autoFocus
    />
    <div className="max-h-72 overflow-y-auto">
      {searchQuery.isLoading && (
        <div className="flex flex-col gap-1 p-1">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="flex items-center gap-3 p-2">
              <Skeleton className="h-20 w-[53px] shrink-0 rounded" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          ))}
        </div>
      )}
      <SearchResultList
        show={!searchQuery.isLoading}
        isFetching={false}
        results={searchQuery.data}
        getKey={(r) => r.tmdbId}
        emptyText="No results found — try adjusting your search"
        renderItem={(result) => (
          <ResultRow
            result={result}
            onSelect={() => matchMutation.mutate(result)}
            disabled={isPending}
          />
        )}
      />
    </div>
  </div>
)}
```

- [ ] **Step 7: Verify TypeScript**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | head -40
```

Expected: no errors.

- [ ] **Step 8: Commit**

```bash
git add components/match-dialog.tsx
git commit -m "refactor: match-dialog uses shared SearchResultList, useDebounce hook, DialogFooter, and fixes shadcn violations"
```

---

## Verification Checklist

After all tasks complete, confirm:

- [ ] `npm run typecheck` passes with zero errors
- [ ] `npm run lint` passes (or only pre-existing warnings)
- [ ] No `space-y-*` classes remain in `match-dialog.tsx` or `collection-match-dialog.tsx`
- [ ] No raw `<button>` tags in `match-dialog.tsx`
- [ ] `SelectedBadge` and `SearchResultList` defined only in `components/dialog-search.tsx`
- [ ] Both dialogs import from `@/components/dialog-search`
- [ ] Both dialogs use `useDebounce` from `@/hooks/use-debounce`
- [ ] `matched` and `auto-confirm` modes in `match-dialog.tsx` use `<DialogFooter>`
