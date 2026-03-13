# Delete Empty Folders — Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "Delete Empty Folders" action to each asset folder card that bulk-deletes all title subdirectories containing no poster file.

**Architecture:** A new `POST /api/asset-folders/[id]/clean-empty` route handles the filesystem scan and deletion server-side. The Asset Folders page gains a `cleanTarget` state, an `AlertDialog` confirmation, a new `useMutation`, and a `FolderX` icon button per card.

**Tech Stack:** Next.js 16 App Router, Node.js `fs` built-ins, TanStack Query v5, shadcn/ui AlertDialog, Sonner toasts, lucide-react

**Spec:** `docs/specs/2026-03-13-delete-empty-folders-design.md`

**Skills referenced:**
- `@nextjs-app-router-fundamentals` — route handler conventions
- `@tanstack-query` — `useMutation` pattern
- `@shadcn` — AlertDialog usage
- `@drizzle-orm` — `getAssetFolderById` lookup

---

## File Map

| File | Action |
|------|--------|
| `app/api/asset-folders/[id]/clean-empty/route.ts` | **Create** — POST route handler |
| `app/asset-folders/page.tsx` | **Modify** — add button, state, dialog, mutation |

---

## Task 1: API Route — `POST /api/asset-folders/[id]/clean-empty`

**Files:**
- Create: `app/api/asset-folders/[id]/clean-empty/route.ts`

- [ ] **Step 1: Create the route file**

Create `app/api/asset-folders/[id]/clean-empty/route.ts` with the following content:

```ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { readdirSync, existsSync, rmSync } from "fs"
import { join } from "path"
import { getAssetFolderById } from "@/lib/db"
import { POSTER_FILENAMES } from "@/lib/posters"

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const folder = getAssetFolderById(id)

    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const entries = readdirSync(folder.path, { withFileTypes: true })
    const emptyDirs = entries
      .filter((e) => e.isDirectory())
      .filter((e) => !POSTER_FILENAMES.some((name) => existsSync(join(folder.path, e.name, name))))

    for (const e of emptyDirs) {
      rmSync(join(folder.path, e.name), { recursive: true, force: true })
    }

    return NextResponse.json({ deleted: emptyDirs.length })
  } catch {
    return NextResponse.json({ error: "Failed to clean empty folders" }, { status: 500 })
  }
}
```

Key points (@nextjs-app-router-fundamentals):
- `export const dynamic = "force-dynamic"` — matches sibling routes
- `params` is `Promise<{ id: string }>` — App Router convention
- Reuses `getAssetFolderById` from `@/lib/db` (same as the DELETE handler in `[id]/route.ts`)
- Reuses `POSTER_FILENAMES` from `@/lib/posters` as the single source of truth

- [ ] **Step 2: Verify TypeScript compiles**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add app/api/asset-folders/[id]/clean-empty/route.ts
git commit -m "feat: add POST /api/asset-folders/[id]/clean-empty route"
```

---

## Task 2: UI — Asset Folders Page

**Files:**
- Modify: `app/asset-folders/page.tsx`

The page already uses `useMutation`, `AlertDialog`, and `toast` from Sonner. This task follows the exact same pattern as the existing `deleteTarget` / `deleteMutation` pair.

- [ ] **Step 1: Add `FolderX` to lucide-react imports**

In `app/asset-folders/page.tsx`, find the lucide import line:

```ts
import { FolderOpen, Plus, Pencil, Trash2, Film, Tv } from "lucide-react"
```

Replace with:

```ts
import { FolderOpen, FolderX, Plus, Pencil, Trash2, Film, Tv } from "lucide-react"
```

- [ ] **Step 2: Add `cleanTarget` state**

After the existing `deleteTarget` state declaration:

```ts
const [deleteTarget, setDeleteTarget] = React.useState<AssetFolder | null>(null)
```

Add:

```ts
const [cleanTarget, setCleanTarget] = React.useState<AssetFolder | null>(null)
```

- [ ] **Step 3: Add `cleanMutation`**

After the existing `deleteMutation` block, add (@tanstack-query — mirrors `deleteMutation` pattern):

```ts
const cleanMutation = useMutation({
  mutationFn: async (id: string) => {
    const res = await fetch(`/api/asset-folders/${id}/clean-empty`, { method: "POST" })
    if (!res.ok) throw new Error("Failed to clean empty folders")
    return res.json() as Promise<{ deleted: number }>
  },
  onSuccess: ({ deleted }, id) => {
    toast.success(
      deleted > 0
        ? `Deleted ${deleted} empty folder${deleted === 1 ? "" : "s"}`
        : "No empty folders found"
    )
    void qc.invalidateQueries({ queryKey: ["posters", id] })
    setCleanTarget(null)
  },
  onError: () => {
    toast.error("Failed to clean empty folders")
  },
})
```

- [ ] **Step 4: Add `FolderX` button to each folder card**

In the action button group, find the existing two buttons:

```tsx
<div className="flex items-center gap-1 shrink-0">
  <Button
    variant="ghost"
    size="icon"
    aria-label={`Edit ${folder.label}`}
    onClick={() => openEdit(folder)}
    className="size-8"
  >
    <Pencil className="size-4" aria-hidden="true" />
  </Button>
  <Button
    variant="ghost"
    size="icon"
    aria-label={`Delete ${folder.label}`}
    onClick={() => setDeleteTarget(folder)}
    className="size-8 text-destructive hover:text-destructive"
  >
    <Trash2 className="size-4" aria-hidden="true" />
  </Button>
</div>
```

Replace with (insert `FolderX` button between Edit and Delete):

```tsx
<div className="flex items-center gap-1 shrink-0">
  <Button
    variant="ghost"
    size="icon"
    aria-label={`Edit ${folder.label}`}
    onClick={() => openEdit(folder)}
    className="size-8"
  >
    <Pencil className="size-4" aria-hidden="true" />
  </Button>
  <Button
    variant="ghost"
    size="icon"
    aria-label={`Delete empty folders in "${folder.label}"`}
    onClick={() => setCleanTarget(folder)}
    className="size-8"
  >
    <FolderX className="size-4" aria-hidden="true" />
  </Button>
  <Button
    variant="ghost"
    size="icon"
    aria-label={`Delete ${folder.label}`}
    onClick={() => setDeleteTarget(folder)}
    className="size-8 text-destructive hover:text-destructive"
  >
    <Trash2 className="size-4" aria-hidden="true" />
  </Button>
</div>
```

- [ ] **Step 5: Add the clean AlertDialog**

After the existing delete `AlertDialog` closing tag, add (@shadcn — mirrors the existing AlertDialog):

```tsx
{/* Delete empty folders confirmation */}
<AlertDialog open={!!cleanTarget} onOpenChange={(o) => { if (!o) setCleanTarget(null) }}>
  <AlertDialogContent>
    <AlertDialogHeader>
      <AlertDialogTitle>Delete empty folders in &ldquo;{cleanTarget?.label}&rdquo;?</AlertDialogTitle>
      <AlertDialogDescription>
        All title subdirectories with no poster file will be permanently deleted from disk. This cannot be undone.
      </AlertDialogDescription>
    </AlertDialogHeader>
    <AlertDialogFooter>
      <AlertDialogCancel>Cancel</AlertDialogCancel>
      <AlertDialogAction
        onClick={() => cleanTarget && cleanMutation.mutate(cleanTarget.id)}
        variant="destructive"
      >
        {cleanMutation.isPending ? "Deleting…" : "Delete Empty Folders"}
      </AlertDialogAction>
    </AlertDialogFooter>
  </AlertDialogContent>
</AlertDialog>
```

- [ ] **Step 6: Verify TypeScript compiles**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add app/asset-folders/page.tsx
git commit -m "feat: add delete empty folders action to asset folder cards"
```

---

## Manual Verification

- [ ] Navigate to Asset Folders page — each folder card has three action icons: pencil, folder-x, trash
- [ ] Click `FolderX` on a folder → AlertDialog opens with correct title and description
- [ ] Cancel → dialog closes, nothing deleted
- [ ] Confirm on a folder with empty title subdirs → toast shows `"Deleted N empty folder(s)"`; poster grid refreshes
- [ ] Confirm on a folder with no empty title subdirs → toast shows `"No empty folders found"`
- [ ] Confirm with server unavailable → toast shows `"Failed to clean empty folders"`
