# Delete Poster Title Directory — Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire the "Delete Folder" menu item on each poster card to hard-delete the title directory from disk and its cached WebP thumbnail, then refresh the grid.

**Architecture:** A new `DELETE /api/asset-folders/[id]/posters/[title]` route handles filesystem deletion server-side. The grid component adds one hoisted `AlertDialog` and a `useMutation` that calls the route; on success it invalidates `["posters", folderId]` to trigger a refetch.

**Spec:** `docs/specs/2026-03-13-poster-title-delete-design.md`

**Tech Stack:** Next.js 16 App Router route handler · `fs.rmSync` · `crypto.createHash` · TanStack Query v5 `useMutation` + `useQueryClient` · shadcn `AlertDialog`

---

## Chunk 1: DELETE Route

### Task 1: Create `app/api/asset-folders/[id]/posters/[title]/route.ts`

**Files:**
- Create: `app/api/asset-folders/[id]/posters/[title]/route.ts`

- [ ] **Step 1: Create the file with the DELETE handler**

```ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync, rmSync } from "fs"
import { join, sep } from "path"
import { createHash } from "crypto"
import { getAssetFolderById } from "@/lib/db"

const THUMBS_DIR = process.env.THUMBS_PATH ?? "/config/thumbs"

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; title: string }> }
) {
  const { id, title } = await params

  // 1. DB lookup — folder.path comes from DB, never from the request
  const folder = getAssetFolderById(id)
  if (!folder) {
    return new NextResponse(null, { status: 404 })
  }

  // 2. Decode and sanitise title
  let decodedTitle: string
  try {
    decodedTitle = decodeURIComponent(title)
  } catch {
    return new NextResponse(null, { status: 400 })
  }

  if (decodedTitle.includes("..") || decodedTitle.includes("/") || decodedTitle.includes("\\")) {
    return new NextResponse(null, { status: 400 })
  }

  // 3. Build and verify source path stays within folder.path
  const titleDir = join(folder.path, decodedTitle)
  if (!titleDir.startsWith(folder.path + sep)) {
    return new NextResponse(null, { status: 403 })
  }

  // 4. Delete title directory and thumb cache
  try {
    rmSync(titleDir, { recursive: true, force: true })

    const hash = createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)
    const cachePath = join(THUMBS_DIR, `${id}_${hash}.webp`)
    if (existsSync(cachePath)) {
      rmSync(cachePath)
    }
  } catch {
    return new NextResponse(null, { status: 500 })
  }

  return new NextResponse(null, { status: 204 })
}
```

- [ ] **Step 2: Verify TypeScript compiles cleanly**

Run: `npm run typecheck`
Expected: no errors relating to the new file

- [ ] **Step 3: Commit**

```bash
git add app/api/asset-folders/[id]/posters/[title]/route.ts
git commit -m "feat: add DELETE /api/asset-folders/[id]/posters/[title] route"
```

---

## Chunk 2: Grid Wiring

### Task 2: Update `components/poster-grid.tsx`

**Files:**
- Modify: `components/poster-grid.tsx`

- [ ] **Step 1: Add new imports at the top of the file**

After the existing `import { useQuery } from "@tanstack/react-query"` line, add:

```ts
import { useMutation, useQueryClient } from "@tanstack/react-query"
```

After the existing shadcn/component imports, add:

```ts
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
```

- [ ] **Step 2: Add the delete fetch function below `fetchPosters`**

After the `fetchPosters` function, add:

```ts
async function deletePosterTitle(folderId: string, title: string): Promise<void> {
  const res = await fetch(
    `/api/asset-folders/${folderId}/posters/${encodeURIComponent(title)}`,
    { method: "DELETE" }
  )
  if (!res.ok) throw new Error("Failed to delete title")
}
```

- [ ] **Step 3: Add state + mutation inside `PosterGrid`, after the `useQuery` call**

After `const { data: posters = [], isLoading, isError } = useQuery(...)`, add:

```ts
const [pendingDelete, setPendingDelete] = React.useState<string | null>(null)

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

- [ ] **Step 4: Wire `onDeleteFolder` into each `<PosterCard>`**

In the virtualizer's item renderer, change:

```tsx
                  <PosterCard
                    title={poster.title}
                    thumbUrl={poster.thumbUrl}
                    cardWidth={cardWidth}
                    hasPoster={poster.hasPoster}
                  />
```

to:

```tsx
                  <PosterCard
                    title={poster.title}
                    thumbUrl={poster.thumbUrl}
                    cardWidth={cardWidth}
                    hasPoster={poster.hasPoster}
                    onDeleteFolder={() => setPendingDelete(poster.title)}
                  />
```

- [ ] **Step 5: Add the hoisted `AlertDialog` before the closing `</div>` of the outer wrapper**

Replace the closing of the return statement:

```tsx
    </div>
  )
}
```

with:

```tsx
      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => { if (!open) setPendingDelete(null) }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &quot;{pendingDelete}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{pendingDelete}&quot; and its poster will be permanently deleted from disk. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setPendingDelete(null)}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() => { if (pendingDelete) deleteMutation.mutate(pendingDelete) }}
            >
              {deleteMutation.isPending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
```

- [ ] **Step 6: Verify TypeScript compiles cleanly**

Run: `npm run typecheck`
Expected: no errors

- [ ] **Step 7: Manual smoke test**

1. Open the app at `http://localhost:5174`
2. Navigate to an asset folder with poster titles
3. Hover over any poster card — the `...` menu button appears bottom-right
4. Click `...` → "Delete Folder"
5. Confirm the `AlertDialog` appears with the correct title name
6. Click "Cancel" — dialog closes, grid is unchanged
7. Click `...` → "Delete Folder" again → click "Delete"
8. Grid refreshes; the deleted title no longer appears
9. Verify the directory is gone from the filesystem and the corresponding `.webp` is gone from `/config/thumbs/`

- [ ] **Step 8: Commit**

```bash
git add components/poster-grid.tsx
git commit -m "feat: wire delete title action in poster grid with AlertDialog"
```
