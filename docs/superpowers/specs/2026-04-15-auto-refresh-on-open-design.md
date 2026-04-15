# Poster Info Dialog — Auto-Refresh on Open

**Date:** 2026-04-15
**Status:** Approved

---

## Overview

When `PosterInfoDialog` opens, it currently fetches the last-known DB snapshot via `GET /info`. The data may be stale — season file detection, TMDB metadata, or the poster itself may have changed since the last manual "Refresh Data". This spec adds automatic refresh-on-open so every dialog open delivers fully up-to-date data.

---

## Design

### Behaviour

When `open` transitions `false → true`:

1. `useMutation` immediately fires `POST /api/asset-folders/[id]/posters/[title]/refresh`.
2. A skeleton layout (see below) is shown for the entire duration — the full refresh + info fetch pipeline.
3. On mutation success → `useQuery` for `GET /info` becomes `enabled` (`staleTime: 0`).
4. On query success → full content renders.
5. On dialog close → mutation state is reset (via `reset()`) so error state doesn't persist across reopens.

On mutation success, the dialog also calls:
```ts
void qc.invalidateQueries({ queryKey: ["posters", folderId] })
```
…to sync the grid card with any updated match / poster state — the same behaviour as the existing "Refresh Data" action in `poster-grid.tsx`.

### Error Handling

Two distinct error surfaces:

| Phase | Condition | UI |
|-------|-----------|----|
| Mutation (refresh) | `POST /refresh` returns non-2xx | "Refresh failed" message + **Retry** button that calls `mutate()` again |
| Query (info fetch) | `GET /info` fails after successful refresh | Existing "Failed to load info." message |
Mutation error renders inside the scrollable body in place of the skeleton:

```tsx
{refreshMutation.isError && !refreshMutation.isPending && (
  <p className="text-sm text-muted-foreground text-center py-8">
    Refresh failed.{" "}
    <Button variant="link" size="sm" className="h-auto p-0" onClick={() => refreshMutation.mutate()}>
      Retry
    </Button>
  </p>
)}
```
### Loading State — Skeleton Layout

The skeleton mirrors the actual content layout for a smooth transition. It is shown whenever `isPending` (mutation) or `isLoading` (query) is true.

**Header area** (never skeletonised — uses static `dirTitle` prop from the start):
- `DialogTitle`: renders `dirTitle` immediately
- `DialogDescription`: renders `…/{dirTitle}` path fallback

**Body skeleton** (replaces content area while loading):

```tsx
{showSkeleton && (
  <div className="flex gap-4 sm:gap-5">
    <Skeleton className="w-28 sm:w-36 aspect-[2/3] rounded-sm shrink-0" />
    <div className="flex-1 min-w-0 flex flex-col gap-2">
      <div className="flex gap-1">
        <Skeleton className="h-5 w-16" />
        <Skeleton className="h-5 w-20" />
      </div>
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-3 w-3/4" />
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-3 w-2/3" />
      <Skeleton className="h-3 w-full" />
      <Skeleton className="h-3 w-3/4" />
      <Skeleton className="h-12 w-full mt-1" />
    </div>
  </div>
)}
```

Requires: `import { Skeleton } from "@/components/ui/skeleton"` added to imports.

No season skeleton — the section only appears after data loads.

### State Machine

```
IDLE (open=false)
  ↓ open → true
REFRESHING  mutation isPending=true   → show skeleton
  ↓ mutation success
FETCHING    query isLoading=true      → show skeleton
  ↓ query success
LOADED      show content
  ↓ open → false
IDLE        mutation.reset()
```

Retry path: `REFRESHING_ERROR` → user clicks Retry → back to `REFRESHING`.

---

## Implementation

### Files changed

| File | Change |
|------|--------|
| `hooks/use-dialog-auto-refresh.ts` | New reusable hook — encapsulates mutation + useEffect + reset |
| `components/poster-info-dialog.tsx` | Consume the hook; replace spinner with skeleton layout |

No API changes — `POST /refresh` and `GET /info` routes are unchanged.

### Props unchanged

`PosterInfoDialogProps` is not modified. The `folderId` and `dirTitle` props already provide everything needed.

### `hooks/use-dialog-auto-refresh.ts`

Encapsulates the mutation lifecycle so any dialog can add auto-refresh in two lines.

```ts
import * as React from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"

type UseDialogAutoRefreshResult = {
  isRefreshing: boolean   // mutation isPending
  isError: boolean        // mutation isError
  isSuccess: boolean      // mutation isSuccess — use as `enabled` gate for useQuery
  retry: () => void       // re-fires the mutation
}

/**
 * Fires POST /refresh when `open` becomes true, resets on close.
 * Invalidates ["posters", folderId] on success.
 *
 * @param folderId  - asset folder id
 * @param dirTitle  - directory title (decoded)
 * @param open      - dialog open state
 */
export function useDialogAutoRefresh(
  folderId: string,
  dirTitle: string,
  open: boolean
): UseDialogAutoRefreshResult {
  const qc = useQueryClient()
  const encodedTitle = encodeURIComponent(dirTitle)

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(
        `/api/asset-folders/${folderId}/posters/${encodedTitle}/refresh`,
        { method: "POST" }
      )
      if (!res.ok) throw new Error("Refresh failed")
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["posters", folderId] })
    },
  })

  // mutate() is stable — [open] is the complete dep array
  React.useEffect(() => {
    if (open) mutation.mutate()
    else mutation.reset()
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  return {
    isRefreshing: mutation.isPending,
    isError: mutation.isError,
    isSuccess: mutation.isSuccess,
    retry: () => mutation.mutate(),
  }
}
```

### `components/poster-info-dialog.tsx` consumption

```ts
const { isRefreshing, isError: isRefreshError, isSuccess: refreshDone, retry } =
  useDialogAutoRefresh(folderId, dirTitle, open)

const { data, isLoading, isError } = useQuery<PosterInfoResponse>({
  queryKey: ["poster-info", folderId, dirTitle],
  queryFn: async () => {
    const res = await fetch(`/api/asset-folders/${folderId}/posters/${encodedTitle}/info`)
    if (!res.ok) throw new Error(`${res.status}`)
    return res.json() as Promise<PosterInfoResponse>
  },
  enabled: open && refreshDone,
  staleTime: 0,
})

const showSkeleton = isRefreshing || isLoading
```

### Loading condition

```ts
const isRefreshing = refreshMutation.isPending
const isFetchingInfo = isLoading   // useQuery isLoading
const showSkeleton = isRefreshing || isFetchingInfo
```

---

## Out of Scope

- Progress indicators for the two phases (refresh vs fetch) — single skeleton covers both
- Cancellation of in-flight refresh if dialog closes mid-request
- Configurable auto-refresh toggle
