# Per-Card Loading State — Design Spec

**Date:** 2026-04-14  
**Status:** Draft

---

## Overview

When any mutation affects a specific poster card (match save, collection match save, refresh data), that card immediately shows a visual loading state while the data refetches. Other cards are unaffected. The loading state clears as soon as the invalidated query resolves.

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

### 2. `poster-grid.tsx` — loading title tracking

Add `const [loadingTitles, setLoadingTitles] = React.useState<ReadonlySet<string>>(new Set())`.

Helper functions (local to component, not exported):
```ts
function startLoading(title: string) {
  setLoadingTitles(prev => new Set(prev).add(title))
}
function stopLoading(title: string) {
  setLoadingTitles(prev => { const s = new Set(prev); s.delete(title); return s })
}
```

Pass `isRefreshing={loadingTitles.has(poster.dirTitle)}` to each `PosterCard`.

---

### 3. Mutation wiring

All mutations that change a single card's state follow the same pattern:

```
startLoading(title)
  → mutate (API call)
  → await qc.invalidateQueries(...)   // waits for refetch to complete
  → stopLoading(title)
```

In React Query v5, `await qc.invalidateQueries(...)` waits for all active observers to finish refetching, so `stopLoading` fires only after fresh data is in the cache.

#### `refreshMutation` (new, in `poster-grid.tsx`)

```ts
mutationFn: async ({ title }: { title: string }) => {
  const res = await fetch(
    `/api/asset-folders/${folderId}/posters/${encodeURIComponent(title)}/refresh`,
    { method: "POST" }
  )
  if (!res.ok) throw new Error("Refresh failed")
},
onMutate: ({ title }) => { startLoading(title) },
onSuccess: async (_, { title }) => {
  await qc.invalidateQueries({ queryKey: ["posters", folderId] })
  stopLoading(title)
  toast.success("Data refreshed")
},
onError: (_, { title }) => {
  stopLoading(title)
  toast.error("Refresh failed")
},
```

#### Match save (`match-dialog.tsx` → grid callback)

Currently, `match-dialog.tsx` manages its own invalidation in `onSuccess`. Move invalidation to the grid:

- Remove `void qc.invalidateQueries({ queryKey: ["matches", folderId] })` from both `onSuccess` handlers in `match-dialog.tsx` (`saveMutation` and `removeMutation`).
- Add `onSaved?: () => Promise<void>` prop to `MatchDialog`.
- Add two separate flushing states to the dialog component:
  ```ts
  const [isSaveFlushing, setIsSaveFlushing] = React.useState(false)
  const [isRemoveFlushing, setIsRemoveFlushing] = React.useState(false)
  ```
- `saveMutation.onSuccess`:
  ```ts
  onSuccess: async () => {
    setIsSaveFlushing(true)
    try { await onSaved?.() } finally { setIsSaveFlushing(false) }
    onOpenChange(false)
  }
  ```
- `removeMutation.onSuccess`:
  ```ts
  onSuccess: async () => {
    setIsRemoveFlushing(true)
    try { await onSaved?.() } finally { setIsRemoveFlushing(false) }
    onOpenChange(false)
  }
  ```
- Pass to `SearchDialog`:
  - `isSaving={saveMutation.isPending || isSaveFlushing}`
  - `isRemoving={removeMutation.isPending || isRemoveFlushing}`
  - Each button only shows its spinner for its own operation.
- Grid provides:
  ```ts
  onSaved={async () => {
    if (!matchDialogTitle) return
    startLoading(matchDialogTitle)
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["posters", folderId] }),
      qc.invalidateQueries({ queryKey: ["matches", folderId] }),
    ])
    stopLoading(matchDialogTitle)
  }}
  ```

**Note:** If the user dismisses the dialog (Escape) while a save is in-flight, `matchDialogTitle` becomes `null` and the grid's `onSaved` callback exits early — the data remains stale until the next refresh. This is acceptable; preventing dismissal during pending state is a future improvement.

#### Collection match save (`collection-match-dialog.tsx` → grid callback)

Same pattern. Remove both `void qc.invalidateQueries(...)` calls from the dialog's `onSuccess`. Add `onSaved?: () => Promise<void>` prop. Add `const [isSaveFlushing, setIsSaveFlushing] = React.useState(false)`. `onSuccess`:
```ts
onSuccess: async () => {
  setIsSaveFlushing(true)
  try { await onSaved?.() } finally { setIsSaveFlushing(false) }
  onOpenChange(false)
}
```
`isSaving={saveMutation.isPending || isSaveFlushing}`. Grid provides:

```ts
onSaved={async () => {
  if (!collectionMatchTitle) return
  startLoading(collectionMatchTitle)
  await Promise.all([
    qc.invalidateQueries({ queryKey: ["posters", folderId] }),
    qc.invalidateQueries({ queryKey: ["collectionMatches", folderId] }),
  ])
  stopLoading(collectionMatchTitle)
}}
```

---

## 4. File Map

| File | Change |
|------|--------|
| `components/poster-card.tsx` | Add `isRefreshing?: boolean` prop + spinner overlay |
| `components/poster-grid.tsx` | Add `loadingTitles` state + helpers; wire `refreshMutation` with loading; wire `onSaved` callbacks for both dialogs |
| `components/match-dialog.tsx` | Add `onSaved?: () => Promise<void>` prop + `isSaveFlushing`/`isRemoveFlushing` states; remove self-managed invalidation; call `onSaved` in both `onSuccess` handlers; update `isSaving`/`isRemoving` |
| `components/collection-match-dialog.tsx` | Add `onSaved?: () => Promise<void>` prop + `isSaveFlushing` state; remove self-managed invalidation; call `onSaved` in `onSuccess`; update `isSaving` |

---

## 5. Notes

- `startLoading` is called in `onMutate` (which runs synchronously before the request, in the same event batch) rather than inside `mutationFn`.
- `stopLoading` is called in both `onSuccess` (after await) and `onError` — loading always clears.
- `matchDialogTitle` and `collectionMatchTitle` are already tracked in the grid (used to gate dialog rendering), so the title is always available in `onSaved`.
- The `onSaved` callback is `async` so the dialog's `onSuccess` can `await` it before closing — this ensures the dialog stays open with a save spinner until the refetch is done and the card has updated.
