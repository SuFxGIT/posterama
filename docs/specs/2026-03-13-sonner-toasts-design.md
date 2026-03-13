# Sonner Toast Notifications — Design Spec

**Date:** 2026-03-13  
**Status:** Approved

---

## Goal

Add sonner toast notifications across all user-facing mutations in Posterama, providing clear success and error feedback for every action without replacing existing inline feedback on the Settings page.

---

## Approach

Approach A — inline `toast()` calls in each `useMutation`'s `onSuccess` and `onError` callbacks. No shared abstraction.

Rationale: Each mutation already has unique `onSuccess` side-effects (closing dialogs, invalidating different queries, updating local state). Adding inline toast calls is the minimum change needed. A shared wrapper would obscure intent and create unnecessary indirection across five mutations.

---

## Infrastructure

- **Install shadcn `sonner` component** via CLI (adds `sonner` npm package + `components/ui/sonner.tsx`).
- **Add `<Toaster />`** once in `app/layout.tsx`. See File Changes section for exact placement — it must be inside `<ThemeProvider>` so it inherits the active theme via `useTheme()`.

---

## Toast Messages

| Action | Location | Success | Error |
|---|---|---|---|
| Create asset folder | `asset-folder-dialog.tsx` | `"Folder added"` | `"Failed to add folder"` + `err.message` description |
| Edit asset folder | `asset-folder-dialog.tsx` | `"Folder updated"` | `"Failed to update folder"` + `err.message` description |
| Delete asset folder | `asset-folders/page.tsx` | `"Folder deleted"` | `"Failed to delete folder"` |
| Delete poster title | `poster-grid.tsx` | `"Title deleted"` | `"Failed to delete title"` |
| Save API key (TMDB / Fanart) | `settings/page.tsx` | `"API key saved"` | `"Failed to save API key"` |
| Clear thumbnail cache | `settings/page.tsx` | `"Cleared N thumbnails"` | `"Failed to clear cache"` |

### Excluded: Test API key

The test-API mutation in `settings/page.tsx` already has rich inline feedback:
- Button changes variant to `success` or `destructive` for 3 seconds
- Error message text appears below the input on failure
- The distinction between `ok: false` (auth failure) and a thrown error (network) is surfaced inline

Adding a toast here would duplicate this feedback. It is excluded from this feature.

---

## File Changes

### `app/layout.tsx`
- Import `Toaster` from `@/components/ui/sonner`
- Render `<Toaster />` as a sibling of `<TooltipProvider>` inside `<ThemeProvider>` (so it inherits the active theme via `useTheme()`):

```tsx
<ThemeProvider>
  <TooltipProvider>
    <SidebarProvider ...>
      ...
    </SidebarProvider>
  </TooltipProvider>
  <Toaster />
</ThemeProvider>
```

### `components/asset-folder-dialog.tsx`
- Import `toast` from `sonner`
- In `mutation.onSuccess`: `toast.success("Folder added")` or `toast.success("Folder updated")` based on `isEdit`
- In `mutation.onError`: `toast.error("Failed to add folder", { description: err.message })` or `toast.error("Failed to update folder", { description: err.message })`
- The API already returns meaningful error messages (e.g. "Folder already exists") — surfacing `err.message` as description adds value

### `app/asset-folders/page.tsx`
- Import `toast` from `sonner`
- In `deleteMutation.onSuccess`: `toast.success("Folder deleted")`
- In `deleteMutation.onError`: `toast.error("Failed to delete folder")`

### `app/settings/page.tsx`
- Import `toast` from `sonner`

**`IntegrationSection` component** (contains `saveMutation`):
- In `saveMutation.onSuccess`: `toast.success("API key saved")`
- In `saveMutation.onError`: `toast.error("Failed to save API key")`
- Existing inline button-state feedback (✓ Saved, 3-second timer, `isSuccess` logic) remains untouched

**`SettingsPage` component** (contains `clearMutation`):
- In `clearMutation.onSuccess`: `toast.success(\`Cleared ${data.deleted} thumbnail${data.deleted === 1 ? "" : "s"}\`)`
- In `clearMutation.onError`: `toast.error("Failed to clear cache")`
- Remove the `clearResult` state variable and its inline "Deleted N files." paragraph — the toast replaces this feedback. The inline text is plain, session-only text with no advantage over the toast.

### `components/poster-grid.tsx`
- Import `toast` from `sonner`
- In `deleteMutation.onSuccess`: `toast.success("Title deleted")`
- In `deleteMutation.onError`: `toast.error("Failed to delete title")`

---

## Constraints

- No changes to `saveMutation` inline button-state feedback (✓ Saved, 3-second timer) on Settings page
- `clearResult` inline text is removed (replaced by toast — the count is surfaced there instead)
- No new hooks, helpers, or abstractions
- `toast()` import is from `sonner` directly (not re-exported), as is convention with this preset
- Error toasts do not include `err.message` as description unless the message is user-meaningful (only asset folder create/edit qualify, since the API returns structured error strings)
