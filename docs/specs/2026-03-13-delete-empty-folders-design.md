# Delete Empty Folders — Design Spec

**Date:** 2026-03-13
**Feature:** Per-asset-folder action to delete all title subdirectories that have no poster file

---

## Overview

Each registered asset folder in Posterama contains title subdirectories (e.g. `Dune (2021)/`). Over time, empty subdirectories accumulate — directories with no `poster.jpg`, `poster.jpeg`, `poster.png`, or `poster.webp` file inside. This feature adds a "Delete Empty Folders" action to each asset folder card on the Asset Folders page, allowing the user to bulk-delete all posterless title subdirs in one operation.

"Empty" is defined as: the title subdirectory contains no poster file matching `POSTER_FILENAMES` from `lib/posters.ts`. A directory may contain other files (video, subtitles, etc.) and still be considered empty by this definition. All such directories are deleted unconditionally — the assumption is that this is a dedicated poster library.

---

## API

### `POST /api/asset-folders/[id]/clean-empty`

**Purpose:** Scan the registered folder path, delete all title subdirs with no poster, return a count.

**Request:** No body required.

**Response (200):**
```json
{ "deleted": 4 }
```

**Response (404):**
```json
{ "error": "Not found" }
```

**Response (500):**
```json
{ "error": "Failed to clean empty folders" }
```

**Logic:**
1. Resolve `id` from path params; look up the asset folder via `getAssetFolderById`. Return 404 if not found.
2. Read all entries in `folder.path` with `readdirSync(..., { withFileTypes: true })`.
3. Filter to directories only.
4. For each directory, check if any filename in `POSTER_FILENAMES` exists inside it using `existsSync`.
5. Collect directories where no poster file exists.
6. Delete each collected directory with `rmSync(path, { recursive: true, force: true })`.
7. Return `{ deleted: count }`.

**File:** `app/api/asset-folders/[id]/clean-empty/route.ts`

---

## UI

### Button placement

A `FolderX` icon button is added to the action group on each folder card, positioned between the existing Edit (pencil) and Delete (trash) buttons:

```
[Edit] [Delete Empty] [Delete Folder]
```

- Variant: `ghost`, size `icon`, `className="size-8"`
- `aria-label`: `Delete empty folders in "${folder.label}"`
- Icon: `FolderX` from `lucide-react`

### State

A single new state variable `cleanTarget: AssetFolder | null` is added alongside the existing `deleteTarget`. Only one of the two dialogs can be open at a time.

### Confirmation dialog

An `AlertDialog` opens when the button is clicked:

- **Title:** `Delete empty folders in "[label]"?`
- **Description:** `All title subdirectories with no poster file will be permanently deleted from disk. This cannot be undone.`
- **Cancel button:** standard
- **Confirm button:** destructive variant — label `"Delete Empty Folders"` (pending: `"Deleting…"`)

### Mutation

A `useMutation` wraps a `POST /api/asset-folders/[id]/clean-empty` fetch call.

```ts
onSuccess: ({ deleted }) => {
  toast.success(
    deleted > 0
      ? `Deleted ${deleted} empty folder${deleted === 1 ? "" : "s"}`
      : "No empty folders found"
  )
  void qc.invalidateQueries({ queryKey: ["posters", cleanTarget.id] })
  setCleanTarget(null)
}
onError: () => {
  toast.error("Failed to clean empty folders")
}
```

The existing `deleteTarget` mutation pattern is mirrored exactly.

---

## Data flow

```
User clicks FolderX button
  → setCleanTarget(folder)
  → AlertDialog opens
    → User confirms
      → cleanMutation.mutate(folder.id)
        → POST /api/asset-folders/[id]/clean-empty
          → scan + rmSync on posterless dirs
          → return { deleted: n }
        → onSuccess: toast + invalidate posters query + close dialog
        → onError: toast.error
```

---

## Constraints

- **No new DB schema changes.** The operation is purely filesystem.
- **No new library dependencies.** Uses Node.js built-ins (`fs`) already used in nearby routes.
- **Reuse `POSTER_FILENAMES`** from `lib/posters.ts` — the single source of truth for what counts as a poster.
- **Toasts supplement UI.** The confirm button shows `"Deleting…"` during pending state (existing pattern); toasts fire in addition.
- **No undo.** `rmSync` is permanent. The AlertDialog description makes this clear.

---

## Files changed

| File | Change |
|------|--------|
| `app/api/asset-folders/[id]/clean-empty/route.ts` | New — POST handler |
| `app/asset-folders/page.tsx` | Add `FolderX` button, `cleanTarget` state, dialog, mutation |
