# Plex Card Refactor — Design Spec

## Goal

Move the `plex-recently-added` task out of `SyncCard` and into its own dedicated `PlexCard`. Eliminate the duplicated card-chrome pattern across `SyncCard`, `ClearThumbnailsCard`, and the new `PlexCard` by extracting a shared `TaskCard` wrapper component.

---

## Context

`app/schedule/page.tsx` currently contains two card components, `SyncCard` and `ClearThumbnailsCard`, that share identical structural markup:

```tsx
<Card>
  <CardHeader>
    <CardTitle className="flex items-center gap-2">
      <Icon className="size-4" aria-hidden="true" />
      Title
    </CardTitle>
  </CardHeader>
  <Separator />
  <CardContent>
    <div className="flex flex-col gap-6">
      {/* children */}
    </div>
  </CardContent>
</Card>
```

Adding `PlexCard` as a third manual copy of this chrome would be a clear DRY violation. The correct fix is to extract `TaskCard` first, then build all three cards on top of it.

`SyncCard` also currently accepts a `plexWatcherTask` prop and optionally renders a `TaskSection` for `plex-recently-added`. That responsibility is moving entirely to `PlexCard`.

---

## Components

### `TaskCard` (new, local to `page.tsx`)

A lightweight presentational wrapper. Renders the shared card chrome: `Card` → `CardHeader` / `CardTitle` (icon + title string) → `Separator` → `CardContent` with a `flex flex-col gap-6` container for children.

```tsx
type TaskCardProps = {
  icon: React.ElementType
  title: string
  children: React.ReactNode
}
```

No state, no mutations, no queries. Pure composition.

### `SyncCard` (refactored)

- Uses `TaskCard` for its outer shell, replacing the inline `Card` markup.
- Drops `plexWatcherTask` from its props type entirely — including the conditional `TaskSection` block and `Separator` for it.
- Props become: `syncTask`, `resyncTask`, `tmdbCache`, `isCancelling`, `cancelVariables`, `onRun`, `onCancel`, `onPatch`, `onFlushTmdb`, `isFlushingTmdb`.

### `PlexCard` (new, local to `page.tsx`)

- Uses `TaskCard` with `Tv` icon (from `lucide-react`) and title `"Plex"`.
- Renders a single `TaskSection` for `plex-recently-added`, passing `Rss` as the `icon` prop (consistent with current usage in `SyncCard`).
- Reads the task description from the existing `SYNC_DESCRIPTIONS["plex-recently-added"]` entry — the entry is kept, not inlined or removed.
- Props: `task`, `isCancelling`, `onRun`, `onCancel`, `onPatch`.

### `ClearThumbnailsCard` (refactored)

- Uses `TaskCard` for its outer shell, replacing the inline `Card` markup.
- Props unchanged.
- Note: `TaskCard` wraps children in `<div className="flex flex-col gap-6">`. Currently `ClearThumbnailsCard.CardContent` renders `TaskSection` as a direct child with no wrapper div. After refactor a wrapper div is present — harmless but acknowledged.

---

## Page Layout

Cards rendered in order:

1. **Metadata** (`SyncCard`) — `library-sync` + `library-resync` + TMDB cache stats
2. **Plex** (`PlexCard`) — `plex-recently-added` — rendered only when `plexWatcherTask` is defined
3. **Image Cache** (`ClearThumbnailsCard`) — `clear-thumbnails`

`PlexCard` is guarded identically to how the Plex section was guarded in `SyncCard` today:

```tsx
{plexWatcherTask && (
  <PlexCard
    task={plexWatcherTask}
    isCancelling={cancelMutation.isPending && cancelMutation.variables === plexWatcherTask.id}
    onRun={(id) => runNowMutation.mutate(id)}
    onCancel={(id) => cancelMutation.mutate(id)}
    onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
  />
)}
```

`isCancelling` is narrowed at the call site (same pattern as `ClearThumbnailsCard`) — `PlexCard` does not receive `cancelVariables`.

---

## File Changes

| File | Change |
|------|--------|
| `app/schedule/page.tsx` | Add `TaskCard`; refactor `SyncCard` and `ClearThumbnailsCard` to use it; add `PlexCard`; update `SchedulePage` render |

No other files are touched. No new files are created. No API, schema, or scheduler changes.

---

## Constraints

- All UI must follow the shadcn radix-lyra preset conventions.
- Icons in `CardTitle` must not have sizing classes — `TaskCard` handles sizing via `size-4` on the icon element (consistent with current `SyncCard` and `ClearThumbnailsCard`).
- `TaskCard` is local to `page.tsx` — not extracted to `components/ui/` since it is only used in one file.
- `SYNC_DESCRIPTIONS` record gains no new entries (Plex Collections is deferred).
- The `Tv` icon is imported from `lucide-react`.
