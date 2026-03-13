# Delete Poster Title Directory — Design Spec

**Date:** 2026-03-13  
**Status:** Draft

---

## Overview

Allow users to hard-delete a title directory (e.g. `Inception (2010)/`) directly from the poster grid via the `...` menu on each poster card. Deletion removes the directory from disk recursively and cleans up the corresponding WebP thumbnail from the cache. The grid refreshes automatically on success.

---

## Decisions Made

| Question | Decision |
|----------|----------|
| Hard delete vs soft exclude | Hard delete from filesystem (`rmSync` recursive) |
| Thumb cache cleanup | Yes — delete the corresponding `.webp` from `THUMBS_DIR` |
| Update strategy | Refetch on success (`invalidateQueries`) — no optimistic updates |
| Confirmation UI | `AlertDialog` hoisted at grid level (one instance, not per-card) |

---

## New Route

**File:** `app/api/asset-folders/[id]/posters/[title]/route.ts`

### `DELETE /api/asset-folders/[id]/posters/[title]`

**Security (path traversal guard):**

1. Look up the asset folder by `id` in the database via `getAssetFolderById(id)`. Return `404` if not found. The folder's `path` comes from the DB — never from the request.
2. URL-decode `title`. Return `400` if decoding throws.
3. Reject `title` if it contains `..`, `/`, or `\`. Return `400`.
4. Build `titleDir = join(folder.path, decodedTitle)`. Return `403` if `titleDir` does not start with `folder.path + sep` (normalised path escape check).

**Deletion:**

5. `rmSync(titleDir, { recursive: true, force: true })` — silently succeeds if the directory was already gone.
6. Compute the thumb cache filename using the same algorithm as `thumb/[title]/route.ts`:
   - `hash = createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)`
   - `cacheFilename = ${id}_${hash}.webp`
   - `cachePath = join(THUMBS_DIR, cacheFilename)` where `THUMBS_DIR = process.env.THUMBS_PATH ?? "/config/thumbs"`
7. If `cachePath` exists, `rmSync(cachePath)`. Silently skip if absent.

**Response:** `204 No Content`.

**Error handling:** Wrap steps 5–7 in a try/catch; return `500` on unexpected errors.

**Imports for this file:**
- `rmSync`, `existsSync` from `"fs"`
- `join`, `sep` from `"path"`
- `createHash` from `"crypto"`
- `NextResponse` from `"next/server"`
- `getAssetFolderById` from `"@/lib/db"`

---

## `components/poster-grid.tsx` Changes

### State

```ts
const [pendingDelete, setPendingDelete] = React.useState<string | null>(null)
```

### Mutation

Extracted fetch function (matches style of `asset-folders/page.tsx`):

```ts
async function deletePosterTitle(folderId: string, title: string): Promise<void> {
  const res = await fetch(
    `/api/asset-folders/${folderId}/posters/${encodeURIComponent(title)}`,
    { method: "DELETE" }
  )
  if (!res.ok) throw new Error("Failed to delete title")
}
```

```ts
const qc = useQueryClient()

const deleteMutation = useMutation({
  mutationFn: (title: string) => deletePosterTitle(folderId, title),
  onSuccess: () => {
    void qc.invalidateQueries({ queryKey: ["posters", folderId] })
    setPendingDelete(null)
  },
  onError: () => {
    setPendingDelete(null)
  },
})
```

**`onError` behaviour (intentional deviation):** Closes the dialog on failure. This differs from asset-folders page (which has no `onError`). The rationale: the title grid refetches on the next query stale time anyway, and keeping the dialog open on a failed delete with no error display would be confusing. A future iteration could add a toast notification.

### AlertDialog (hoisted at grid level)

One `AlertDialog` component at the bottom of the grid's return JSX.

```tsx
<AlertDialog
  open={pendingDelete !== null}
  onOpenChange={(open) => { if (!open) setPendingDelete(null) }}
>
```

- **Title:** `Delete "${pendingDelete}"?` — matches the pattern in `asset-folders/page.tsx` which embeds the item name in the title.
- **Description:** `"${pendingDelete}" and its poster will be permanently deleted from disk. This cannot be undone.`
- **Cancel:** closes dialog (`setPendingDelete(null)`), no mutation
- **Confirm button:** `variant="destructive"`, label `"Delete"` (or `"Deleting…"` while `deleteMutation.isPending`), `disabled={deleteMutation.isPending}` (intentional improvement — prevents double-submit; `asset-folders/page.tsx` omits `disabled`). On click: calls `deleteMutation.mutate(pendingDelete!)`.

`onOpenChange` is required so that pressing Escape also clears `pendingDelete` — without it the dialog would reopen immediately since `open` is still driven by state.

### Card wiring

Pass `onDeleteFolder={() => setPendingDelete(item.title)}` to each `<PosterCard>` in the virtualised item renderer.

---

## Imports Added to `poster-grid.tsx`

- `useMutation`, `useQueryClient` from `@tanstack/react-query`
- `AlertDialog`, `AlertDialogAction`, `AlertDialogCancel`, `AlertDialogContent`, `AlertDialogDescription`, `AlertDialogFooter`, `AlertDialogHeader`, `AlertDialogTitle` from `@/components/ui/alert-dialog`

---

## Files Changed

| File | Action |
|------|--------|
| `app/api/asset-folders/[id]/posters/[title]/route.ts` | **Create** — DELETE handler |
| `components/poster-grid.tsx` | **Modify** — add mutation, AlertDialog, wire `onDeleteFolder` |

`components/poster-card.tsx` is **not changed** — it already exposes `onDeleteFolder?: () => void`, wires it to the "Delete Folder" `DropdownMenuItem`, and renders `variant="destructive"` on that item. No further changes needed.

---

## Edge Cases

| Case | Handling |
|------|----------|
| Title directory already gone | `rmSync` with `force: true` — no error |
| Thumb cache file already gone | `existsSync` check before `rmSync` — no error |
| Path traversal attempt in `title` | Sanitise + boundary check → 403/400 |
| `folderId` not in DB | DB lookup → 404 |
| Disk error during `rmSync` | try/catch → 500 |
| User cancels dialog | `setPendingDelete(null)`, mutation never called |
| Delete while previous delete in flight | Not possible — dialog blocks interaction while `isPending` |

---

## Consistency with Existing Patterns

- Route structure mirrors `app/api/asset-folders/[id]/thumb/[title]/route.ts` (same param shape, same DB lookup, same sanitisation).
- Mutation + `invalidateQueries` + `AlertDialog` at page level mirrors `app/asset-folders/page.tsx`.
- `onSuccess` clears the pending state to dismiss the dialog (same as `setDeleteTarget(null)` in asset-folders page).
