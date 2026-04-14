# Per-Card Loading State — Design Spec

**Date:** 2026-04-14  
**Status:** Approved

---

## Overview

When any mutation affects a specific poster card (match save, collection match save, refresh data, or any future operation), that card immediately shows a visual loading state while the data refetches. Other cards are unaffected. The loading state clears when the refetch completes.

The mechanism is a React Context (`PosterLoadingContext`) that exposes a single `refreshCard(dirTitle)` function. Any component mounted inside `PosterGrid` — current or future — calls `usePosterLoading()` and then `refreshCard(dirTitle)` after its mutation succeeds. The function handles the overlay, the invalidation, and the cleanup internally. No `onSaved` props. No manual `startLoading`/`stopLoading`. No per-caller `invalidateQueries`.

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
const [loadingTitles, setLoadingTitles] = React.useState<ReadonlySet<string>>(new Set())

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
<PosterLoadingContext.Provider value={{ refreshCard }}>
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
  void refreshCard(dirTitle)   // overlay appears, refetch runs, overlay clears
  onOpenChange(false)          // dialog closes immediately
}
```

No `invalidateQueries` in the dialog. No `startLoading`/`stopLoading`. No flushing states. The card overlay signals the in-progress refetch behind the closed dialog.

#### `match-dialog.tsx`

- Add `const { refreshCard } = usePosterLoading()` at component top.
- Remove `void qc.invalidateQueries({ queryKey: ["matches", folderId] })` from both `onSuccess` handlers.
- `saveMutation.onSuccess`:
  ```ts
  onSuccess: () => {
    void refreshCard(dirTitle)
    toast.success("Match saved")
    onOpenChange(false)
  }
  ```
- `removeMutation.onSuccess` — same, with `toast.success("Match removed")`.
- `isSaving={saveMutation.isPending}`, `isRemoving={removeMutation.isPending}` — unchanged, no extra states.

**Note:** `["matches", folderId]` is now invalidated by `refreshCard` → No, it is not — `refreshCard` only invalidates `["posters"]`. The `matches` query still needs its own invalidation in `match-dialog.tsx`. Add it back:
```ts
onSuccess: () => {
  void qc.invalidateQueries({ queryKey: ["matches", folderId] })  // keep — updates match detail cache
  void refreshCard(dirTitle)   // handles ["posters"] + card overlay
  toast.success("Match saved")
  onOpenChange(false)
}
```

#### `collection-match-dialog.tsx`

- Add `const { refreshCard } = usePosterLoading()` at component top.
- Remove both `void qc.invalidateQueries(...)` calls from `onSuccess`.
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
| `components/poster-card.tsx` | Add `isRefreshing?: boolean` prop + spinner overlay |
| `components/poster-grid.tsx` | Add `loadingTitles` state + `refreshCard` callback; wrap JSX in `PosterLoadingContext.Provider`; pass `isRefreshing` to cards |
| `components/match-dialog.tsx` | Call `usePosterLoading()`; replace self-managed `["matches"]` invalidation + separate `["posters"]` invalidation with `refreshCard` + keep `["matches"]` invalidation; simplify `isSaving`/`isRemoving` |
| `components/collection-match-dialog.tsx` | Call `usePosterLoading()`; replace `["posters"]` invalidation with `refreshCard`; keep `["collectionMatches"]` invalidation; simplify `isSaving` |

---

## 6. Notes

- `refreshCard` is wrapped in `useCallback([qc, folderId])`. The context value object is re-created when `folderId` changes (never in practice) but stable otherwise — consumers do not re-render unnecessarily.
- `refreshCard` uses `try/finally` internally so the overlay always clears even if `invalidateQueries` throws.
- `refreshCard` only invalidates `["posters", folderId]`. Dialogs that also maintain a separate detail cache (e.g. `["matches"]`, `["collectionMatches"]`) keep their own `void qc.invalidateQueries(...)` call alongside `refreshCard` — that cache invalidation is their own concern, not the card's.
- Dialogs close immediately; the card overlay is the only in-progress signal after close. This is intentional — holding dialogs open waiting for refetch adds complexity with no user benefit.
- Future mutations: one import (`usePosterLoading`), one call (`void refreshCard(dirTitle)`). That's the full integration cost.
