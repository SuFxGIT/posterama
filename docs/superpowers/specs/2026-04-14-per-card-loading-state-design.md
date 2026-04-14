# Per-Card Loading State — Design Spec

**Date:** 2026-04-14  
**Status:** Approved

---

## Overview

When any mutation affects a specific poster card (match save, collection match save, refresh data, or any future operation), that card immediately shows a visual loading state while the data refetches. Other cards are unaffected. The loading state clears when the refetch completes.

The mechanism is a React Context (`PosterLoadingContext`) that exposes `startLoading(title)` and `stopLoading(title)`. Any component mounted inside `PosterGrid` — current or future — calls `usePosterLoading()` directly. No `onSaved` props. No coupling between dialogs and grid internals.

Currently, `invalidateQueries(["posters", folderId])` refetches silently in the background — the card shows stale data for the full round-trip with no feedback.

---

## Design

### 1. `PosterCard` — loading overlay

Add `isRefreshing?: boolean` prop. When `true`, render a semi-transparent overlay on the poster image area containing a centered spinner. The card's metadata area (title, year, badge) is unaffected.

```tsx
{isRefreshing && (
  <div className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-sm">
    <Spinner className="size-6 text-muted-foreground" />
  </div>
)}
```

Overlay sits above the poster image but below the `...` menu trigger so the menu remains accessible.

---

### 2. `PosterLoadingContext` (new file)

Create `components/poster-loading-context.tsx`:

```tsx
"use client"

import * as React from "react"

type PosterLoadingContextValue = {
  startLoading: (title: string) => void
  stopLoading:  (title: string) => void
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

Add state and stable callbacks:

```ts
const [loadingTitles, setLoadingTitles] = React.useState<ReadonlySet<string>>(new Set())

const startLoading = React.useCallback((title: string) => {
  setLoadingTitles(prev => new Set(prev).add(title))
}, [])

const stopLoading = React.useCallback((title: string) => {
  setLoadingTitles(prev => { const s = new Set(prev); s.delete(title); return s })
}, [])
```

Wrap the returned JSX in:
```tsx
<PosterLoadingContext.Provider value={{ startLoading, stopLoading }}>
  {/* existing grid JSX */}
</PosterLoadingContext.Provider>
```

Pass `isRefreshing={loadingTitles.has(poster.dirTitle)}` to each `PosterCard`.

---

### 4. Mutation wiring in dialogs

All mutations follow the same pattern. Each dialog calls `usePosterLoading()` at the top of the component. In `onSuccess`, it fires and forgets the invalidation sequence, then closes immediately:

```ts
onSuccess: () => {
  void (async () => {
    startLoading(dirTitle)
    await Promise.all([ ...qc.invalidateQueries calls... ])
    stopLoading(dirTitle)
  })()
  onOpenChange(false)
}
```

The dialog closes instantly. The card in the grid shows the overlay spinner while the refetch runs in the background. No `onSaved` prop. No flushing states.

#### `match-dialog.tsx`

- Add `const { startLoading, stopLoading } = usePosterLoading()` at component top.
- Remove `void qc.invalidateQueries({ queryKey: ["matches", folderId] })` from both `onSuccess` handlers.
- `saveMutation.onSuccess`:
  ```ts
  onSuccess: () => {
    void (async () => {
      startLoading(dirTitle)
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["posters", folderId] }),
        qc.invalidateQueries({ queryKey: ["matches", folderId] }),
      ])
      stopLoading(dirTitle)
    })()
    toast.success("Match saved")
    onOpenChange(false)
  }
  ```
- `removeMutation.onSuccess` — same, with `toast.success("Match removed")`.
- `isSaving={saveMutation.isPending}`, `isRemoving={removeMutation.isPending}` — no flushing states.

#### `collection-match-dialog.tsx`

- Add `const { startLoading, stopLoading } = usePosterLoading()` at component top.
- Remove both `void qc.invalidateQueries(...)` calls from `onSuccess`.
- `saveMutation.onSuccess`:
  ```ts
  onSuccess: () => {
    void (async () => {
      startLoading(dirTitle)
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["posters", folderId] }),
        qc.invalidateQueries({ queryKey: ["collectionMatches", folderId] }),
      ])
      stopLoading(dirTitle)
    })()
    onOpenChange(false)
  }
  ```
- `isSaving={saveMutation.isPending}` — no flushing state.

> **Refresh Data and future mutations:** call `usePosterLoading()` directly; follow the same fire-and-forget pattern. No changes to `PosterCard`, `PosterGrid`, or this context are required.

---

## 5. File Map

| File | Change |
|------|--------|
| `components/poster-loading-context.tsx` | New — `PosterLoadingContext` + `usePosterLoading` hook |
| `components/poster-card.tsx` | Add `isRefreshing?: boolean` prop + spinner overlay |
| `components/poster-grid.tsx` | Add `loadingTitles` state + `startLoading`/`stopLoading` callbacks; wrap JSX in `PosterLoadingContext.Provider`; pass `isRefreshing` to cards |
| `components/match-dialog.tsx` | Call `usePosterLoading()`; fire-and-forget loading in both `onSuccess` handlers; remove self-managed `["matches"]` invalidation; simplify `isSaving`/`isRemoving` |
| `components/collection-match-dialog.tsx` | Call `usePosterLoading()`; fire-and-forget loading in `onSuccess`; remove self-managed invalidations; simplify `isSaving` |

---

## 6. Notes

- `startLoading`/`stopLoading` are wrapped in `useCallback` with no deps so the context value is stable and does not cause additional renders in consumers.
- Dialogs close immediately on API success; the card overlay signals the in-progress refetch. No need to hold the dialog open during refetch.
- `stopLoading` is always called in the async IIFE's finally-equivalent position. If invalidation throws, it should still be called — consider wrapping in `try/finally` in each dialog's IIFE if robustness is needed.
- Future mutations (e.g. Refresh Data) use `onMutate` to call `startLoading` synchronously before the request, then `await invalidate` + `stopLoading` in `onSuccess`, `stopLoading` in `onError`. Dialogs use fire-and-forget because the dialog itself has no visible indicator post-close.
