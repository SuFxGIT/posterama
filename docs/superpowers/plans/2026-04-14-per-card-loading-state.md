# Per-Card Loading State Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: ✅ Implemented**

**Goal:** Add a skeleton-in-place loading state to individual poster cards, driven by a shared React Context that any dialog can call with a single `refreshCard(dirTitle)` after its mutation succeeds.

**Architecture:** A new `PosterLoadingContext` provides `refreshCard(dirTitle)` to all components inside `PosterGrid`. Calling it adds the card to a `loadingTitles` set (showing a skeleton), awaits `invalidateQueries(["posters", folderId])`, then removes the title from the set (skeleton disappears). Dialogs call it after their own mutations succeed — they keep their own detail-cache invalidations alongside.

**Tech Stack:** React 18 context/hooks, TanStack Query v5 `invalidateQueries`, shadcn `Skeleton` (already in project), TypeScript strict mode, Next.js 16 App Router (`"use client"` components).

---

## File Map

| File | Action |
|------|--------|
| `components/poster-loading-context.tsx` | **Create** — `PosterLoadingContext` + `usePosterLoading` hook |
| `components/poster-card.tsx` | **Modify** — add `isRefreshing?: boolean` prop + skeleton early return |
| `components/poster-grid.tsx` | **Modify** — import context, add state + callback + ctxValue, wrap JSX in Provider, pass `isRefreshing` to each card |
| `components/match-dialog.tsx` | **Modify** — import `usePosterLoading`, add `refreshCard` call in both mutation handlers |
| `components/collection-match-dialog.tsx` | **Modify** — import `usePosterLoading`, replace `["posters"]` invalidation with `refreshCard` |

---

### Task 1: Create PosterLoadingContext

**Skills:** `next-best-practices`

**Files:**
- Create: `components/poster-loading-context.tsx`

- [ ] **Step 1: Load skills**

  Read the following skill in full before proceeding:
  - `superpowers:next-best-practices`

- [ ] **Step 2: Create the context file**

  Create `components/poster-loading-context.tsx` with this exact content:

  ```tsx
  "use client"

  import * as React from "react"

  type PosterLoadingContextValue = {
    refreshCard: (dirTitle: string) => Promise<void>
  }

  export const PosterLoadingContext =
    React.createContext<PosterLoadingContextValue | null>(null)

  export function usePosterLoading(): PosterLoadingContextValue {
    const ctx = React.useContext(PosterLoadingContext)
    if (!ctx) throw new Error("usePosterLoading must be used within PosterGrid")
    return ctx
  }
  ```

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

---

### Task 2: Add `isRefreshing` prop to PosterCard

**Skills:** `shadcn`

**Files:**
- Modify: `components/poster-card.tsx`

- [ ] **Step 1: Load skills**

  Read the following skill in full before proceeding:
  - `superpowers:shadcn`

- [ ] **Step 2: Add `isRefreshing` to the `PosterCardProps` type**

  In `components/poster-card.tsx`, find the `PosterCardProps` type. Add `isRefreshing?: boolean` after `hasPoster`:

  ```ts
  // Before:
    hasPoster: boolean
    onDeleteFolder?: () => void

  // After:
    hasPoster: boolean
    isRefreshing?: boolean
    onDeleteFolder?: () => void
  ```

- [ ] **Step 3: Destructure `isRefreshing` in the function signature**

  Find the component function destructuring. Add `isRefreshing` alongside `hasPoster`:

  ```ts
  // Before:
    thumbUrl, cardWidth, hasPoster,
    onDeleteFolder, onEditPoster,

  // After:
    thumbUrl, cardWidth, hasPoster, isRefreshing,
    onDeleteFolder, onEditPoster,
  ```

- [ ] **Step 4: Add skeleton early return**

  In the function body, `imgHeight` is defined as the third line after the state declarations:

  ```ts
  const imgHeight = Math.round(cardWidth * 1.5)
  ```

  Add the early return immediately after it:

  ```tsx
  const imgHeight = Math.round(cardWidth * 1.5)

  if (isRefreshing) {
    return (
      <div>
        <Skeleton className="rounded-none" style={{ height: imgHeight }} />
        <div className="mt-2 flex flex-col gap-1">
          <Skeleton className="h-5 w-3/4" />
          <Skeleton className="h-6 w-1/2" />
        </div>
      </div>
    )
  }
  ```

  `Skeleton` is already imported — no import change needed.

- [ ] **Step 5: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

---

### Task 3: Wire PosterGrid — provide context, pass `isRefreshing`

**Skills:** `tanstack-query`, `next-best-practices`

**Files:**
- Modify: `components/poster-grid.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:tanstack-query`
  - `superpowers:next-best-practices`

- [ ] **Step 2: Add the context import**

  In `components/poster-grid.tsx`, find these two import lines:

  ```ts
  import { PosterToolbar } from "@/components/poster-toolbar"
  import { usePosterFilters } from "@/hooks/use-poster-filters"
  ```

  Add the context import after them:

  ```ts
  import { PosterToolbar } from "@/components/poster-toolbar"
  import { usePosterFilters } from "@/hooks/use-poster-filters"
  import { PosterLoadingContext } from "@/components/poster-loading-context"
  ```

- [ ] **Step 3: Add `loadingTitles` state, `refreshCard` callback, and `ctxValue`**

  Inside `PosterGrid`, `qc` is declared just before `deleteMutation`:

  ```ts
  const qc = useQueryClient()
  const deleteMutation = useMutation({
  ```

  Add three declarations immediately after `const qc = useQueryClient()`:

  ```ts
  const qc = useQueryClient()

  const [loadingTitles, setLoadingTitles] = React.useState<ReadonlySet<string>>(new Set<string>())

  const refreshCard = React.useCallback(async (title: string) => {
    setLoadingTitles(prev => new Set(prev).add(title))
    try {
      await qc.invalidateQueries({ queryKey: ["posters", folderId] })
    } finally {
      setLoadingTitles(prev => { const s = new Set(prev); s.delete(title); return s })
    }
  }, [qc, folderId])

  const ctxValue = React.useMemo(() => ({ refreshCard }), [refreshCard])

  const deleteMutation = useMutation({
  ```

- [ ] **Step 4: Wrap the return in the Provider**

  The current `return` statement opens with:

  ```tsx
  return (
    <div className="flex h-full flex-col">
  ```

  And its closing line (just before the closing `}` of `PosterGrid`) is:

  ```tsx
    </div>
  )
  ```

  Wrap it:

  ```tsx
  return (
    <PosterLoadingContext.Provider value={ctxValue}>
      <div className="flex h-full flex-col">
  ```

  And at the very end:

  ```tsx
      </div>
    </PosterLoadingContext.Provider>
  )
  ```

- [ ] **Step 5: Pass `isRefreshing` to each `PosterCard`**

  In the virtualizer render, `PosterCard` is currently rendered as:

  ```tsx
                  <PosterCard
                    dirTitle={poster.dirTitle}
                    displayTitle={poster.displayTitle}
                    year={poster.year}
                    isMatched={poster.isMatched}
                    isCollection={poster.isCollection}
                    collectionMatchState={poster.isCollection ? getCollectionMatchState(collectionMatches[poster.dirTitle]) : undefined}
                    thumbUrl={poster.thumbUrl}
                    cardWidth={cardWidth}
                    hasPoster={poster.hasPoster}
                    onDeleteFolder={() => setPendingDelete(poster.dirTitle)}
                    isMatchEligible={!poster.isCollection && (poster.isMatched || parseDirectoryTitle(poster.dirTitle).strategy !== "none")}
                    onMatchClick={() => setMatchDialogTitle(poster.dirTitle)}
                    onCollectionMatchClick={() => setCollectionMatchTitle(poster.dirTitle)}
                  />
  ```

  Add `isRefreshing` after `hasPoster`:

  ```tsx
                  <PosterCard
                    dirTitle={poster.dirTitle}
                    displayTitle={poster.displayTitle}
                    year={poster.year}
                    isMatched={poster.isMatched}
                    isCollection={poster.isCollection}
                    collectionMatchState={poster.isCollection ? getCollectionMatchState(collectionMatches[poster.dirTitle]) : undefined}
                    thumbUrl={poster.thumbUrl}
                    cardWidth={cardWidth}
                    hasPoster={poster.hasPoster}
                    isRefreshing={loadingTitles.has(poster.dirTitle)}
                    onDeleteFolder={() => setPendingDelete(poster.dirTitle)}
                    isMatchEligible={!poster.isCollection && (poster.isMatched || parseDirectoryTitle(poster.dirTitle).strategy !== "none")}
                    onMatchClick={() => setMatchDialogTitle(poster.dirTitle)}
                    onCollectionMatchClick={() => setCollectionMatchTitle(poster.dirTitle)}
                  />
  ```

- [ ] **Step 6: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 7: Commit**

  ```bash
  git add components/poster-loading-context.tsx components/poster-card.tsx components/poster-grid.tsx
  git commit -m "feat: add PosterLoadingContext + skeleton-in-place per card"
  ```

---

### Task 4: Wire match-dialog.tsx

**Skills:** `tanstack-query`

**Files:**
- Modify: `components/match-dialog.tsx`

- [ ] **Step 1: Load skills**

  Read the following skill in full before proceeding:
  - `superpowers:tanstack-query`

- [ ] **Step 2: Add the `usePosterLoading` import**

  In `components/match-dialog.tsx`, the last import line is:

  ```ts
  import { formatTitleWithYear, type ParsedTitle } from "@/lib/utils"
  ```

  Add after it:

  ```ts
  import { formatTitleWithYear, type ParsedTitle } from "@/lib/utils"
  import { usePosterLoading } from "@/components/poster-loading-context"
  ```

- [ ] **Step 3: Destructure `refreshCard` at the top of the component**

  Inside `MatchDialog`, the first line is:

  ```ts
  const qc = useQueryClient()
  ```

  Add immediately after:

  ```ts
  const qc = useQueryClient()
  const { refreshCard } = usePosterLoading()
  ```

- [ ] **Step 4: Update `saveMutation.onSuccess`**

  Current:

  ```ts
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: ["matches", folderId] })
        toast.success("Match saved")
        onOpenChange(false)
      },
  ```

  New:

  ```ts
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: ["matches", folderId] })
        void refreshCard(dirTitle)
        toast.success("Match saved")
        onOpenChange(false)
      },
  ```

- [ ] **Step 5: Update `removeMutation.onSuccess`**

  Current:

  ```ts
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: ["matches", folderId] })
        toast.success("Match removed")
        onOpenChange(false)
      },
  ```

  New:

  ```ts
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: ["matches", folderId] })
        void refreshCard(dirTitle)
        toast.success("Match removed")
        onOpenChange(false)
      },
  ```

- [ ] **Step 6: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

---

### Task 5: Wire collection-match-dialog.tsx

**Skills:** `tanstack-query`

**Files:**
- Modify: `components/collection-match-dialog.tsx`

- [ ] **Step 1: Load skills**

  Read the following skill in full before proceeding:
  - `superpowers:tanstack-query`

- [ ] **Step 2: Add the `usePosterLoading` import**

  In `components/collection-match-dialog.tsx`, the last import line is:

  ```ts
  import { useDebounce } from "@/hooks/use-debounce"
  ```

  Add after it:

  ```ts
  import { useDebounce } from "@/hooks/use-debounce"
  import { usePosterLoading } from "@/components/poster-loading-context"
  ```

- [ ] **Step 3: Destructure `refreshCard` inside the component**

  Inside `CollectionMatchDialog`, `qc` is declared just before `saveMutation`:

  ```ts
  const qc = useQueryClient()
  const saveMutation = useMutation({
  ```

  Add immediately after `const qc = useQueryClient()`:

  ```ts
  const qc = useQueryClient()
  const { refreshCard } = usePosterLoading()
  const saveMutation = useMutation({
  ```

- [ ] **Step 4: Update `saveMutation.onSuccess`**

  Current:

  ```ts
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: ["posters", folderId] })
        void qc.invalidateQueries({ queryKey: ["collectionMatches", folderId] })
        onOpenChange(false)
      },
  ```

  New (remove `["posters"]` invalidation, keep `["collectionMatches"]`, add `refreshCard`):

  ```ts
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: ["collectionMatches", folderId] })
        void refreshCard(dirTitle)
        onOpenChange(false)
      },
  ```

- [ ] **Step 5: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 6: Commit**

  ```bash
  git add components/match-dialog.tsx components/collection-match-dialog.tsx
  git commit -m "feat: wire match dialogs to refreshCard"
  ```

---

### Task 6: Final verification

**Skills:** `verification-before-completion`

**Files:** none

- [ ] **Step 1: Load skills**

  Read the following skill in full before proceeding:
  - `superpowers:verification-before-completion`

- [ ] **Step 2: Full typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: exit 0, no errors.

- [ ] **Step 3: Lint**

  ```bash
  npm run lint
  ```

  Expected: no errors.

- [ ] **Step 4: Visual smoke test**

  Start the dev server and open a folder with posters. Verify:

  1. Open the Match dialog on a poster → save a match → dialog closes → card instantly shows skeleton → skeleton disappears when refetch completes.
  2. Open the Match dialog → remove a match → same skeleton behaviour.
  3. Open the Collection Match dialog → save → same skeleton behaviour.
  4. All other cards in the grid remain unchanged while a single card is refreshing.
  5. TypeScript strict mode: no runtime console errors.
