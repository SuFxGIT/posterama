# Sonner Toast Notifications Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add sonner toast notifications to all user-facing mutations in Posterama, providing success and error feedback for every action.

**Architecture:** Install the shadcn `sonner` component (adds `sonner` npm dep + `components/ui/sonner.tsx`), mount `<Toaster />` once in the root layout inside `<ThemeProvider>`, then add inline `toast.success()` / `toast.error()` calls to each of the five mutations across four files. No new abstractions — each toast call sits directly in the mutation's `onSuccess`/`onError`. The `clearResult` inline feedback in Settings is removed; the toast carries that information instead.

**Tech Stack:** sonner, shadcn/ui (radix-lyra preset), Next.js App Router, TanStack Query v5

**Spec:** `docs/specs/2026-03-13-sonner-toasts-design.md`

---

## File Map

| File | Change |
|---|---|
| `components/ui/sonner.tsx` | **Create** — installed by shadcn CLI |
| `app/layout.tsx` | **Modify** — add `<Toaster />` import + render |
| `components/asset-folder-dialog.tsx` | **Modify** — add toast to create/edit mutation |
| `app/asset-folders/page.tsx` | **Modify** — add toast to delete folder mutation |
| `app/settings/page.tsx` | **Modify** — add toast to save API key + clear cache; remove `clearResult` state |
| `components/poster-grid.tsx` | **Modify** — add toast to delete poster title mutation |

---

## Chunk 1: Install + Wire Infrastructure

### Task 1: Install the sonner shadcn component

**Files:**
- Create: `components/ui/sonner.tsx` (via CLI)

- [ ] **Step 1: Install the component**

```bash
npx shadcn@latest add sonner
```

Expected: CLI adds `sonner` to `package.json` dependencies and creates `components/ui/sonner.tsx`.

- [ ] **Step 2: Verify the file was created**

```bash
cat components/ui/sonner.tsx
```

Expected: file exists and exports a `Toaster` component that uses `next-themes`.

---

### Task 2: Mount `<Toaster />` in the root layout

**Files:**
- Modify: `app/layout.tsx`

The `<Toaster />` must be inside `<ThemeProvider>` so it picks up the active theme via `next-themes`. Place it as a sibling of `<TooltipProvider>`.

- [ ] **Step 1: Add the import**

In `app/layout.tsx`, add after the existing imports:

```tsx
import { Toaster } from "@/components/ui/sonner"
```

- [ ] **Step 2: Render `<Toaster />`**

Change:
```tsx
          <ThemeProvider>
            <TooltipProvider>
              <SidebarProvider className="h-svh overflow-hidden">
                <AppSidebar />
                <SidebarInset className="min-h-0 overflow-hidden">{children}</SidebarInset>
              </SidebarProvider>
            </TooltipProvider>
          </ThemeProvider>
```

To:
```tsx
          <ThemeProvider>
            <TooltipProvider>
              <SidebarProvider className="h-svh overflow-hidden">
                <AppSidebar />
                <SidebarInset className="min-h-0 overflow-hidden">{children}</SidebarInset>
              </SidebarProvider>
            </TooltipProvider>
            <Toaster />
          </ThemeProvider>
```

- [ ] **Step 3: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add components/ui/sonner.tsx app/layout.tsx package.json package-lock.json
git commit -m "feat: install sonner and mount Toaster in root layout"
```

---

## Chunk 2: Add Toasts to Mutations

### Task 3: Asset folder dialog — create + edit toasts

**Files:**
- Modify: `components/asset-folder-dialog.tsx`

The `mutation` in this component handles both create (`isEdit === false`) and edit (`isEdit === true`) using the same `useMutation`. Add a `toast.success` in `onSuccess` and a `toast.error` in `onError`. The API already returns structured error strings (e.g. `"Folder already exists"`) so surface `err.message` as the toast description on error.

- [ ] **Step 1: Add the import**

At the top of `components/asset-folder-dialog.tsx`, add:

```tsx
import { toast } from "sonner"
```

- [ ] **Step 2: Add toast calls to the mutation**

Change:
```tsx
  const mutation = useMutation({
    mutationFn: (values: AddFormValues | EditFormValues) =>
      isEdit
        ? updateFolder(folder.id, values as EditFormValues)
        : createFolder(values as AddFormValues),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["asset-folders"] })
      onOpenChange(false)
    },
  })
```

To:
```tsx
  const mutation = useMutation({
    mutationFn: (values: AddFormValues | EditFormValues) =>
      isEdit
        ? updateFolder(folder.id, values as EditFormValues)
        : createFolder(values as AddFormValues),
    onSuccess: () => {
      toast.success(isEdit ? "Folder updated" : "Folder added")
      void qc.invalidateQueries({ queryKey: ["asset-folders"] })
      onOpenChange(false)
    },
    onError: (err) => {
      toast.error(isEdit ? "Failed to update folder" : "Failed to add folder", {
        description: err.message,
      })
    },
  })
```

- [ ] **Step 3: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors.

---

### Task 4: Asset folders page — delete folder toast

**Files:**
- Modify: `app/asset-folders/page.tsx`

- [ ] **Step 1: Add the import**

At the top of `app/asset-folders/page.tsx`, add:

```tsx
import { toast } from "sonner"
```

- [ ] **Step 2: Add toast calls to deleteMutation**

Change:
```tsx
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteFolder(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["asset-folders"] })
      setDeleteTarget(null)
    },
  })
```

To:
```tsx
  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteFolder(id),
    onSuccess: () => {
      toast.success("Folder deleted")
      void qc.invalidateQueries({ queryKey: ["asset-folders"] })
      setDeleteTarget(null)
    },
    onError: () => {
      toast.error("Failed to delete folder")
    },
  })
```

- [ ] **Step 3: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors.

---

### Task 5: Settings page — save API key + clear cache toasts

**Files:**
- Modify: `app/settings/page.tsx`

Two mutations live in this file:
1. `saveMutation` — inside the `IntegrationSection` sub-component (around line 71)
2. `clearMutation` — inside the `SettingsPage` default export (around line 183)

Also remove the `clearResult` state and the inline "Deleted N files." paragraph it drives — the toast carries this information instead.

- [ ] **Step 1: Add the import**

At the top of `app/settings/page.tsx`, add:

```tsx
import { toast } from "sonner"
```

- [ ] **Step 2: Add toast calls to `saveMutation` (in `IntegrationSection`)**

Change:
```tsx
  const saveMutation = useMutation({
    mutationFn: async (key: string) => {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [settingsField]: key }),
      })
      if (!res.ok) throw new Error("Failed to save")
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["settings"] }),
  })
```

To:
```tsx
  const saveMutation = useMutation({
    mutationFn: async (key: string) => {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [settingsField]: key }),
      })
      if (!res.ok) throw new Error("Failed to save")
    },
    onSuccess: () => {
      toast.success("API key saved")
      void qc.invalidateQueries({ queryKey: ["settings"] })
    },
    onError: () => {
      toast.error("Failed to save API key")
    },
  })
```

- [ ] **Step 3: Add toast calls to `clearMutation` (in `SettingsPage`)**

Change:
```tsx
  const clearMutation = useMutation({
    mutationFn: clearCache,
    onSuccess: (data) => {
      setClearResult(data.deleted)
      setConfirmClearOpen(false)
      // Poster thumbnails are gone — invalidate so grids refetch
      void qc.invalidateQueries({ queryKey: ["posters"] })
    },
  })
```

To:
```tsx
  const clearMutation = useMutation({
    mutationFn: clearCache,
    onSuccess: (data) => {
      toast.success(`Cleared ${data.deleted} thumbnail${data.deleted === 1 ? "" : "s"}`)
      setConfirmClearOpen(false)
      // Poster thumbnails are gone — invalidate so grids refetch
      void qc.invalidateQueries({ queryKey: ["posters"] })
    },
    onError: () => {
      toast.error("Failed to clear cache")
    },
  })
```

- [ ] **Step 4: Remove `clearResult` state and its inline paragraph**

Remove the `clearResult` state declaration:
```tsx
  const [clearResult, setClearResult] = React.useState<number | null>(null)
```

Remove the `setClearResult(null)` call in the button's `onClick`:
```tsx
    onClick={() => { setClearResult(null); setConfirmClearOpen(true) }}
```
→ becomes:
```tsx
    onClick={() => setConfirmClearOpen(true)}
```

Remove the inline paragraph:
```tsx
                  {clearResult !== null && (
                    <p className="text-xs text-muted-foreground">
                      Deleted {clearResult} {clearResult === 1 ? "file" : "files"}.
                    </p>
                  )}
```

- [ ] **Step 5: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors. TypeScript will catch any remaining references to `clearResult` or `setClearResult` that were missed.

---

### Task 6: Poster grid — delete poster title toast

**Files:**
- Modify: `components/poster-grid.tsx`

- [ ] **Step 1: Add the import**

At the top of `components/poster-grid.tsx`, add:

```tsx
import { toast } from "sonner"
```

- [ ] **Step 2: Add toast calls to `deleteMutation`**

Change:
```tsx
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

To:
```tsx
  const deleteMutation = useMutation({
    mutationFn: (title: string) => deletePosterTitle(folderId, title),
    onSuccess: () => {
      toast.success("Title deleted")
      void qc.invalidateQueries({ queryKey: ["posters", folderId] })
      setPendingDelete(null)
    },
    onError: () => {
      toast.error("Failed to delete title")
      setPendingDelete(null)
    },
  })
```

- [ ] **Step 3: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 4: Commit all mutation changes**

```bash
git add components/asset-folder-dialog.tsx app/asset-folders/page.tsx app/settings/page.tsx components/poster-grid.tsx
git commit -m "feat: add sonner toast notifications to all mutations"
```

---

## Chunk 3: Verify

### Task 7: Manual verification checklist

Start the dev server and exercise each action:

- [ ] **Add asset folder** → success toast `"Folder added"` appears
- [ ] **Edit asset folder** → success toast `"Folder updated"` appears
- [ ] **Delete asset folder** → success toast `"Folder deleted"` appears
- [ ] **Save API key** → success toast `"API key saved"` appears; button still shows ✓ Saved for 3s
- [ ] **Test API key** → no toast; only button variant + inline error text (unchanged)
- [ ] **Clear thumbnail cache** → success toast `"Cleared N thumbnails"` appears; no inline "Deleted N files." text
- [ ] **Delete poster title** → success toast `"Title deleted"` appears
- [ ] **Simulate error** (e.g. disconnect network, trigger a mutation) → error toast appears
- [ ] **Toasts respect dark/light theme** — verify in both modes
