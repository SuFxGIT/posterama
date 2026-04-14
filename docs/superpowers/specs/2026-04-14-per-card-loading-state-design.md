# Per-Card Loading State — Design Spec

**Date:** 2026-04-14  
**Status:** ✅ Implemented

---

## Overview

When any mutation affects a specific poster card (match save, collection match save, refresh data, or any future operation), that card immediately shows a visual loading state while the data refetches. Other cards are unaffected. The loading state clears when the refetch completes.

The mechanism is a React Context (`PosterLoadingContext`) that exposes a single `refreshCard(dirTitle)` function. Any component mounted inside `PosterGrid` — current or future — calls `usePosterLoading()` and then `refreshCard(dirTitle)` after its mutation succeeds. The function handles the loading state, the invalidation, and the cleanup internally. No `onSaved` props. No manual `startLoading`/`stopLoading`. No per-caller `invalidateQueries`.

Currently, `invalidateQueries(["posters", folderId])` refetches silently in the background — the card shows stale data for the full round-trip with no feedback.

---

## Design

### 1. `PosterCard` — skeleton in place

Add `isRefreshing?: boolean` prop. When `true`, render a `Skeleton` that fills the exact card dimensions, replacing the card entirely. The card's content (image, title, badge, menu) is not rendered while loading.

```tsx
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

No layout shift — the virtualizer fixes each card's dimensions regardless. Matches the grid's initial load behaviour exactly.

---

### 2. `PosterLoadingContext` (new file)

Create `components/poster-loading-context.tsx`:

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

### 3. `poster-grid.tsx` — provide context

Add state and the single composite callback. `qc` and `folderId` are already available in this component:

```ts
const [loadingTitles, setLoadingTitles] = React.useState<ReadonlySet<string>>(new Set<string>())

const refreshCard = React.useCallback(async (title: string) => {
  setLoadingTitles(prev => new Set(prev).add(title))
  try {
    await qc.invalidateQueries({ queryKey: ["posters", folderId] })
  } finally {
    setLoadingTitles(prev => { const s = new Set(prev); s.delete(title); return s })
  }
}, [qc, folderId])
```

Wrap the returned JSX in:
```tsx
const ctxValue = React.useMemo(() => ({ refreshCard }), [refreshCard])
// ...
<PosterLoadingContext.Provider value={ctxValue}>
  {/* existing grid JSX */}
</PosterLoadingContext.Provider>
```

Pass `isRefreshing={loadingTitles.has(poster.dirTitle)}` to each `PosterCard`.

---

### 4. Mutation wiring in dialogs

Every dialog calls `usePosterLoading()` at the top of the component and fires `refreshCard(dirTitle)` after its mutation succeeds. That's the entire contract:

```ts
const { refreshCard } = usePosterLoading()

onSuccess: () => {
  void refreshCard(dirTitle)   // skeleton appears, refetch runs, skeleton clears
  onOpenChange(false)          // dialog closes immediately
}
```

No `invalidateQueries` in the dialog. No `startLoading`/`stopLoading`. No flushing states. The card skeleton signals the in-progress refetch behind the closed dialog.

#### `match-dialog.tsx`

- Add `const { refreshCard } = usePosterLoading()` at component top.
- Keep `void qc.invalidateQueries({ queryKey: ["matches", folderId] })` in both `onSuccess` handlers — `refreshCard` only invalidates `["posters"]` and does not touch the matches detail cache.
- Add `void refreshCard(dirTitle)` after the `["matches"]` invalidation in both handlers.
- `isSaving={saveMutation.isPending}`, `isRemoving={removeMutation.isPending}` — unchanged, no extra states.

Final shape for both handlers:
```ts
onSuccess: () => {
  void qc.invalidateQueries({ queryKey: ["matches", folderId] })  // own detail cache
  void refreshCard(dirTitle)   // ["posters"] + card skeleton
  toast.success("Match saved")
  onOpenChange(false)
}
```

#### `collection-match-dialog.tsx`

- Add `const { refreshCard } = usePosterLoading()` at component top.
- Remove `void qc.invalidateQueries({ queryKey: ["posters", folderId] })` from `onSuccess` — replaced by `refreshCard`.
- Keep `void qc.invalidateQueries({ queryKey: ["collectionMatches", folderId] })` — `refreshCard` does not touch it.
- `saveMutation.onSuccess`:
  ```ts
  onSuccess: () => {
    void qc.invalidateQueries({ queryKey: ["collectionMatches", folderId] })  // keep — updates collection detail cache
    void refreshCard(dirTitle)
    onOpenChange(false)
  }
  ```
- `isSaving={saveMutation.isPending}` — no extra states.

> **Any future modal or mutation:** call `usePosterLoading()`, call `void refreshCard(dirTitle)` after the API succeeds. No other wiring needed.

---

## 5. File Map

| File | Change |
|------|---------|
| `components/poster-loading-context.tsx` | New — `PosterLoadingContext` + `usePosterLoading` hook exposing `refreshCard(dirTitle)` |
| `components/poster-card.tsx` | Add `isRefreshing?: boolean` prop + skeleton-in-place early return |
| `components/poster-grid.tsx` | Add `loadingTitles` state + `refreshCard` callback; wrap JSX in `PosterLoadingContext.Provider`; pass `isRefreshing` to cards |
| `components/match-dialog.tsx` | Call `usePosterLoading()`; replace self-managed `["matches"]` invalidation + separate `["posters"]` invalidation with `refreshCard` + keep `["matches"]` invalidation; simplify `isSaving`/`isRemoving` |
| `components/collection-match-dialog.tsx` | Call `usePosterLoading()`; replace `["posters"]` invalidation with `refreshCard`; keep `["collectionMatches"]` invalidation; simplify `isSaving` |

---

## 6. Notes

- `refreshCard` is wrapped in `useCallback([qc, folderId])`, and the context value is wrapped in `useMemo(() => ({ refreshCard }), [refreshCard])`. The context value reference is stable across renders — consumers do not re-render unnecessarily.
- `refreshCard` uses `try/finally` internally so the skeleton always clears even if `invalidateQueries` throws.
- `refreshCard` only invalidates `["posters", folderId]`. Dialogs that also maintain a separate detail cache (e.g. `["matches"]`, `["collectionMatches"]`) keep their own `void qc.invalidateQueries(...)` call alongside `refreshCard` — that cache invalidation is their own concern, not the card's.
- **Concurrent calls on the same title are not supported.** If `refreshCard(title)` is called while a previous call for that same title is still in flight, the first call to finish will clear the skeleton prematurely. This cannot happen with the current mutations — dialogs close on `onSuccess` before a second call is possible, and the dropdown menu closes on item select. Future callers must ensure they cannot trigger `refreshCard` on the same title concurrently.
- **Navigation during in-flight refresh:** if the user navigates away while `refreshCard` is running, the `setLoadingTitles` call in `finally` fires after the component unmounts. React 18 removed the warning for this pattern; the state update is processed but has no visible effect since the component tree is gone. Harmless.
- Dialogs close immediately; the card skeleton is the only in-progress signal after close. This is intentional — holding dialogs open waiting for refetch adds complexity with no user benefit.
- Future mutations: one import (`usePosterLoading`), one call (`void refreshCard(dirTitle)`). That's the full integration cost.
