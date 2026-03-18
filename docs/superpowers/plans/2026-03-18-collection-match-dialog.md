# Collection Match Dialog Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a manual match dialog for collection-type poster items that lets users independently link a folder to a live Plex collection and/or a TMDB collection, storing members immediately on save.

**Architecture:** New `CollectionMatchDialog` component mirrors the `MatchDialog` pattern — parent bulk-fetches collection match data into a `["collectionMatches", folderId]` query, passes `currentMatch` as a prop, and the dialog manages Plex + TMDB search independently with inline debounce. Five new API routes handle search and persistence. A Zod validator in `lib/validators.ts` guards the save route.

**Tech Stack:** Next.js App Router, Drizzle ORM (better-sqlite3, synchronous), TanStack Query v5, shadcn/ui (radix-lyra), lucide-react, Zod

---

## File Map

| File | Action |
|---|---|
| `lib/plex-collection-sync.ts` | Modify — export `sanitizeDirName` |
| `lib/validators.ts` | Modify — add `matchCollectionSchema` |
| `app/api/asset-folders/[id]/collections/route.ts` | Create — GET bulk fetch for pre-population |
| `app/api/asset-folders/[id]/plex-collections/search/route.ts` | Create — GET live Plex search |
| `app/api/tmdb/collections/search/route.ts` | Create — GET TMDB collection search |
| `app/api/asset-folders/[id]/collections/match/route.ts` | Create — POST save match + fetch members |
| `components/collection-match-dialog.tsx` | Create — new dialog component |
| `components/poster-card.tsx` | Modify — add collection match trigger |
| `components/poster-grid.tsx` | Modify — add query + state + render dialog |

---

### Task 1: Foundation — export `sanitizeDirName`, add `matchCollectionSchema`

**Skills:** none

**Files:**
- Modify: `lib/plex-collection-sync.ts`
- Modify: `lib/validators.ts`

- [ ] **Step 1: Export `sanitizeDirName` from `lib/plex-collection-sync.ts`**

Change line 13 from `function sanitizeDirName` to `export function sanitizeDirName`. No other changes.

```ts
// lib/plex-collection-sync.ts line 13 — before:
function sanitizeDirName(title: string): string {

// after:
export function sanitizeDirName(title: string): string {
```

- [ ] **Step 2: Add `matchCollectionSchema` to `lib/validators.ts`**

Append after `matchPosterSchema`:

```ts
export const matchCollectionSchema = z.object({
  dirTitle: z.string().min(1, "dirTitle is required"),
  plexRatingKey: z.string().nullable(),
  tmdbId: z.number().int().positive().nullable(),
  tmdbPosterPath: z.string().nullable(),
})

export type MatchCollectionInput = z.infer<typeof matchCollectionSchema>
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add lib/plex-collection-sync.ts lib/validators.ts
git commit -m "feat: export sanitizeDirName; add matchCollectionSchema"
```

---

### Task 2: API — three GET routes (bulk fetch, Plex search, TMDB search)

**Skills:** `drizzle-orm`, `nextjs-app-router-fundamentals`

**Files:**
- Create: `app/api/asset-folders/[id]/collections/route.ts`
- Create: `app/api/asset-folders/[id]/plex-collections/search/route.ts`
- Create: `app/api/tmdb/collections/search/route.ts`

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `superpowers:drizzle-orm`
- `superpowers:nextjs-app-router-fundamentals`

- [ ] **Step 2: Create `app/api/asset-folders/[id]/collections/route.ts`**

Returns all `plexCollections` rows for the folder as `Record<title, CollectionMatchEntry>`, keyed by the sanitized title (the dir name stored in DB). Mirrors the `GET /api/asset-folders/[id]/matches` pattern.

```ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { db, getAssetFolderById } from "@/lib/db"
import { plexCollections } from "@/lib/schema"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const folder = getAssetFolderById(id)
    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const rows = db
      .select({
        title: plexCollections.title,
        plexRatingKey: plexCollections.plexRatingKey,
        tmdbId: plexCollections.tmdbId,
        tmdbPosterPath: plexCollections.tmdbPosterPath,
      })
      .from(plexCollections)
      .where(eq(plexCollections.folderId, id))
      .all()

    const result = Object.fromEntries(
      rows.map((r) => [
        r.title,
        {
          plexRatingKey: r.plexRatingKey,
          tmdbId: r.tmdbId,
          tmdbPosterPath: r.tmdbPosterPath,
        },
      ])
    )

    return NextResponse.json(result)
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
```

- [ ] **Step 3: Create `app/api/asset-folders/[id]/plex-collections/search/route.ts`**

Fetches all Plex collections per library key, filters server-side. Returns `[]` when Plex not configured or no library keys set (silent fallback is intentional — Plex being unconfigured is not an error in the search context).

```ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { db, getAssetFolderById, getSettings } from "@/lib/db"
import { fetchPlexCollections } from "@/lib/plex"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const { searchParams } = new URL(request.url)
    const q = (searchParams.get("q") ?? "").trim().toLowerCase()

    if (!q) {
      return NextResponse.json([])
    }

    const folder = getAssetFolderById(id)
    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const settings = getSettings()
    if (!settings?.plexUrl || !settings?.plexToken || !folder.plexLibraryKeys?.length) {
      return NextResponse.json([])
    }

    const allCollections = (
      await Promise.all(
        folder.plexLibraryKeys.map((key) =>
          fetchPlexCollections(settings.plexUrl!, settings.plexToken!, key)
        )
      )
    ).flat()

    const filtered = allCollections.filter((c) =>
      c.title.toLowerCase().includes(q)
    )

    return NextResponse.json(filtered)
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
```

- [ ] **Step 4: Create `app/api/tmdb/collections/search/route.ts`**

Mirrors `app/api/tmdb/search/route.ts` exactly — same error-handling pattern (422/502/500), same settings lookup.

```ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { searchCollections, TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const q = searchParams.get("q")

    if (!q) {
      return NextResponse.json({ error: "q is required" }, { status: 400 })
    }

    const settings = getSettings()
    const apiKey = settings?.tmdbApiKey ?? ""

    const results = await searchCollections(q, apiKey)

    return NextResponse.json(results)
  } catch (err) {
    if (err instanceof TmdbConfigError) {
      return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
    }
    if (err instanceof TmdbUpstreamError) {
      return NextResponse.json({ error: "TMDB request failed" }, { status: 502 })
    }
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
```

- [ ] **Step 5: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add app/api/asset-folders/\[id\]/collections/route.ts \
        app/api/asset-folders/\[id\]/plex-collections/search/route.ts \
        app/api/tmdb/collections/search/route.ts
git commit -m "feat: add collection GET, Plex search, and TMDB collection search routes"
```

---

### Task 3: API — POST save match route

**Skills:** `drizzle-orm`, `nextjs-app-router-fundamentals`

**Files:**
- Create: `app/api/asset-folders/[id]/collections/match/route.ts`

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `superpowers:drizzle-orm`
- `superpowers:nextjs-app-router-fundamentals`

- [ ] **Step 2: Create the route**

Key points:
- Validate body with `matchCollectionSchema.safeParse` — 400 on failure
- Sanitize `dirTitle` with exported `sanitizeDirName`
- Fetch Plex members **before** the DB transaction (async network call)
- Single DB transaction: upsert `plexCollections` row, delete + re-insert `collection_members`
- Drizzle is synchronous (better-sqlite3): use `.run()` not `await`, `.get()` not `.then()`
- Returns `204 No Content`

```ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { nanoid } from "nanoid"
import { eq, sql } from "drizzle-orm"
import { db, getAssetFolderById, getSettings } from "@/lib/db"
import { plexCollections, collectionMembers } from "@/lib/schema"
import { matchCollectionSchema } from "@/lib/validators"
import { sanitizeDirName } from "@/lib/plex-collection-sync"
import { fetchPlexCollectionMembers } from "@/lib/plex"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const folder = getAssetFolderById(id)
    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const body: unknown = await request.json()
    const parsed = matchCollectionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }

    const sanitizedTitle = sanitizeDirName(parsed.data.dirTitle)

    // Fetch members before DB transaction (async, must be outside synchronous transaction)
    let members: { dirName: string }[] = []
    if (parsed.data.plexRatingKey) {
      const settings = getSettings()
      if (!settings?.plexUrl || !settings?.plexToken) {
        return NextResponse.json({ error: "Plex is not configured" }, { status: 422 })
      }
      members = await fetchPlexCollectionMembers(
        settings.plexUrl,
        settings.plexToken,
        parsed.data.plexRatingKey
      )
    }

    db.transaction((tx) => {
      const row = tx
        .insert(plexCollections)
        .values({
          id: nanoid(),
          folderId: id,
          title: sanitizedTitle,
          plexRatingKey: parsed.data.plexRatingKey,
          tmdbId: parsed.data.tmdbId,
          tmdbPosterPath: parsed.data.tmdbPosterPath,
        })
        .onConflictDoUpdate({
          target: [plexCollections.folderId, plexCollections.title],
          set: {
            plexRatingKey: parsed.data.plexRatingKey,
            tmdbId: parsed.data.tmdbId,
            tmdbPosterPath: parsed.data.tmdbPosterPath,
            matchedAt: sql`(unixepoch() * 1000)`,
          },
        })
        .returning({ id: plexCollections.id })
        .get()

      if (!row) throw new Error("upsert returned no row")

      tx.delete(collectionMembers).where(eq(collectionMembers.collectionId, row.id)).run()

      for (const { dirName } of members) {
        tx.insert(collectionMembers)
          .values({ collectionId: row.id, memberTitle: dirName })
          .run()
      }
    })

    return new NextResponse(null, { status: 204 })
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add app/api/asset-folders/\[id\]/collections/match/route.ts
git commit -m "feat: add POST /collections/match route with Plex member fetch"
```

---

### Task 4: `CollectionMatchDialog` component

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Create: `components/collection-match-dialog.tsx`

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `superpowers:shadcn`
- `superpowers:tanstack-query`

- [ ] **Step 2: Create the component**

Rules enforced:
- No sizing classes on icons inside shadcn components (`Button`, etc.)
- `Spinner` + `data-icon="inline-start"` + `disabled` for loading button — no `isPending` prop
- `gap-*` not `space-y-*`; `size-*` for square dims
- Semantic color tokens only (`text-muted-foreground`, not raw colors)
- `X` icon buttons inside `Button` use no sizing classes (component handles it)
- `DialogTitle` required for accessibility
- Inline debounce: `useEffect` + `setTimeout`/`clearTimeout` — no hook or library
- `useQuery` `enabled` flag to skip fetch when query is empty

```tsx
"use client"

import * as React from "react"
import { X } from "lucide-react"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Separator } from "@/components/ui/separator"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"

export type CollectionMatchEntry = {
  plexRatingKey: string | null
  tmdbId: number | null
  tmdbPosterPath: string | null
}

type PlexResult = { ratingKey: string; title: string; summary: string | null }
type TmdbResult = { tmdbId: number; title: string; posterPath: string | null }

type SelectedPlex = { ratingKey: string; title: string }
type SelectedTmdb = { tmdbId: number; title: string; posterPath: string | null }

type CollectionMatchDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  dirTitle: string
  folderId: string
  currentMatch: CollectionMatchEntry | null
}

async function searchPlex(folderId: string, q: string): Promise<PlexResult[]> {
  const res = await fetch(
    `/api/asset-folders/${folderId}/plex-collections/search?q=${encodeURIComponent(q)}`
  )
  if (!res.ok) return []
  return (await res.json()) as PlexResult[]
}

async function searchTmdb(q: string): Promise<TmdbResult[]> {
  const res = await fetch(`/api/tmdb/collections/search?q=${encodeURIComponent(q)}`)
  if (!res.ok) return []
  return (await res.json()) as TmdbResult[]
}

async function saveMatch(
  folderId: string,
  payload: {
    dirTitle: string
    plexRatingKey: string | null
    tmdbId: number | null
    tmdbPosterPath: string | null
  }
): Promise<void> {
  const res = await fetch(`/api/asset-folders/${folderId}/collections/match`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  })
  if (!res.ok) throw new Error("Failed to save match")
}

export function CollectionMatchDialog({
  open,
  onOpenChange,
  dirTitle,
  folderId,
  currentMatch,
}: CollectionMatchDialogProps) {
  // Plex search state
  const [plexQuery, setPlexQuery] = React.useState("")
  const [debouncedPlexQuery, setDebouncedPlexQuery] = React.useState("")
  const [selectedPlex, setSelectedPlex] = React.useState<SelectedPlex | null>(null)

  // TMDB search state
  const [tmdbQuery, setTmdbQuery] = React.useState("")
  const [debouncedTmdbQuery, setDebouncedTmdbQuery] = React.useState("")
  const [selectedTmdb, setSelectedTmdb] = React.useState<SelectedTmdb | null>(null)

  // Reset state when dialog opens, pre-populate from currentMatch
  React.useEffect(() => {
    if (open) {
      setSelectedPlex(
        currentMatch?.plexRatingKey
          ? { ratingKey: currentMatch.plexRatingKey, title: dirTitle }
          : null
      )
      setSelectedTmdb(
        currentMatch?.tmdbId
          ? {
              tmdbId: currentMatch.tmdbId,
              title: dirTitle,
              posterPath: currentMatch.tmdbPosterPath ?? null,
            }
          : null
      )
      setPlexQuery("")
      setTmdbQuery("")
      setDebouncedPlexQuery("")
      setDebouncedTmdbQuery("")
    }
  }, [open, currentMatch, dirTitle])

  // Inline debounce — mirrors MatchDialog pattern
  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedPlexQuery(plexQuery), 300)
    return () => clearTimeout(timer)
  }, [plexQuery])

  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedTmdbQuery(tmdbQuery), 300)
    return () => clearTimeout(timer)
  }, [tmdbQuery])

  const { data: plexResults, isFetching: plexFetching } = useQuery({
    queryKey: ["plex-collection-search", folderId, debouncedPlexQuery],
    queryFn: () => searchPlex(folderId, debouncedPlexQuery),
    enabled: debouncedPlexQuery.length >= 2,
    staleTime: 60 * 1000,
  })

  const { data: tmdbResults, isFetching: tmdbFetching } = useQuery({
    queryKey: ["tmdb-collection-search", debouncedTmdbQuery],
    queryFn: () => searchTmdb(debouncedTmdbQuery),
    enabled: debouncedTmdbQuery.length >= 2,
    staleTime: 60 * 1000,
  })

  const qc = useQueryClient()
  const saveMutation = useMutation({
    mutationFn: () =>
      saveMatch(folderId, {
        dirTitle,
        plexRatingKey: selectedPlex?.ratingKey ?? null,
        tmdbId: selectedTmdb?.tmdbId ?? null,
        tmdbPosterPath: selectedTmdb?.posterPath ?? null,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["posters", folderId] })
      void qc.invalidateQueries({ queryKey: ["collectionMatches", folderId] })
      onOpenChange(false)
    },
    onError: () => {
      toast.error("Failed to save match")
    },
  })

  const showPlexResults = debouncedPlexQuery.length >= 2
  const showTmdbResults = debouncedTmdbQuery.length >= 2

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Match Collection</DialogTitle>
        </DialogHeader>

        {/* Plex section */}
        <div className="flex flex-col gap-3">
          <p className="text-sm font-medium">Plex Collection</p>
          {selectedPlex ? (
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="flex-1 truncate">
                {selectedPlex.title}
              </Badge>
              <Button
                variant="ghost"
                size="icon"
                className="size-6 shrink-0"
                onClick={() => setSelectedPlex(null)}
                aria-label="Remove Plex link"
              >
                <X />
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Not linked</p>
          )}
          <Input
            placeholder="Search Plex collections…"
            value={plexQuery}
            onChange={(e) => setPlexQuery(e.target.value)}
          />
          {showPlexResults && (
            <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
              {plexFetching && <Skeleton className="h-8 w-full" />}
              {!plexFetching && plexResults?.length === 0 && (
                <p className="px-2 py-1.5 text-sm text-muted-foreground">No results</p>
              )}
              {plexResults?.map((r) => (
                <Button
                  key={r.ratingKey}
                  variant="ghost"
                  className="h-auto justify-start py-1.5"
                  onClick={() => {
                    setSelectedPlex({ ratingKey: r.ratingKey, title: r.title })
                    setPlexQuery("")
                  }}
                >
                  <div className="flex flex-col items-start">
                    <span className="text-sm">{r.title}</span>
                    {r.summary && (
                      <span className="max-w-xs truncate text-xs text-muted-foreground">
                        {r.summary}
                      </span>
                    )}
                  </div>
                </Button>
              ))}
            </div>
          )}
        </div>

        <Separator />

        {/* TMDB section */}
        <div className="flex flex-col gap-3">
          <p className="text-sm font-medium">TMDB Collection</p>
          {selectedTmdb ? (
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="flex-1 truncate">
                {selectedTmdb.title}
              </Badge>
              <Button
                variant="ghost"
                size="icon"
                className="size-6 shrink-0"
                onClick={() => setSelectedTmdb(null)}
                aria-label="Remove TMDB link"
              >
                <X />
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Not linked</p>
          )}
          <Input
            placeholder="Search TMDB collections…"
            value={tmdbQuery}
            onChange={(e) => setTmdbQuery(e.target.value)}
          />
          {showTmdbResults && (
            <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
              {tmdbFetching && <Skeleton className="h-8 w-full" />}
              {!tmdbFetching && tmdbResults?.length === 0 && (
                <p className="px-2 py-1.5 text-sm text-muted-foreground">No results</p>
              )}
              {tmdbResults?.map((r) => (
                <Button
                  key={r.tmdbId}
                  variant="ghost"
                  className="h-auto justify-start py-1.5"
                  onClick={() => {
                    setSelectedTmdb({
                      tmdbId: r.tmdbId,
                      title: r.title,
                      posterPath: r.posterPath,
                    })
                    setTmdbQuery("")
                  }}
                >
                  <span className="text-sm">{r.title}</span>
                </Button>
              ))}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
            {saveMutation.isPending && <Spinner data-icon="inline-start" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add components/collection-match-dialog.tsx
git commit -m "feat: add CollectionMatchDialog component"
```

---

### Task 5: Wire up `PosterCard` + `PosterGrid`

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Modify: `components/poster-card.tsx`
- Modify: `components/poster-grid.tsx`

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `superpowers:shadcn`
- `superpowers:tanstack-query`

- [ ] **Step 2: Update `components/poster-card.tsx`**

Add `Library` to lucide imports. Add `onCollectionMatchClick` prop. Replace the hardcoded match menu item logic with collection-aware branching.

Add to props type and destructuring:
```ts
// in PosterCardProps:
onCollectionMatchClick?: () => void
```

Add `Library` to the lucide import line:
```ts
import { ImageOff, Library, Link, MoreHorizontal, Pencil, Trash2, Unlink } from "lucide-react"
```

Replace the existing `isMatchEligible && (...)` DropdownMenuItem block with:
```tsx
{isCollection ? (
  <DropdownMenuItem onSelect={onCollectionMatchClick}>
    <Library />
    {isMatched ? "Fix Match" : "Match Collection"}
  </DropdownMenuItem>
) : (
  isMatchEligible && (
    <DropdownMenuItem onSelect={onMatchClick}>
      <Link />
      {isMatched ? "Fix Match" : "Match"}
    </DropdownMenuItem>
  )
)}
```

- [ ] **Step 3: Update `components/poster-grid.tsx`**

Add imports:
```ts
import { CollectionMatchDialog } from "@/components/collection-match-dialog"
import type { CollectionMatchEntry } from "@/components/collection-match-dialog"
```

Add `fetchCollectionMatches` function alongside `fetchMatches`:
```ts
async function fetchCollectionMatches(
  folderId: string
): Promise<Record<string, CollectionMatchEntry>> {
  const res = await fetch(`/api/asset-folders/${folderId}/collections`)
  if (!res.ok) throw new Error("Failed to load collection matches")
  return (await res.json()) as Record<string, CollectionMatchEntry>
}
```

Add `collectionMatches` query alongside the existing `matches` query:
```ts
const { data: collectionMatches = {} } = useQuery<Record<string, CollectionMatchEntry>>({
  queryKey: ["collectionMatches", folderId],
  queryFn: () => fetchCollectionMatches(folderId),
  staleTime: 5 * 60 * 1000,
})
```

Add `collectionMatchTitle` state alongside `matchDialogTitle`:
```ts
const [collectionMatchTitle, setCollectionMatchTitle] = React.useState<string | null>(null)
```

Pass `onCollectionMatchClick` to `PosterCard` inside the virtualizer map:
```tsx
onCollectionMatchClick={() => setCollectionMatchTitle(poster.dirTitle)}
```

Add `<CollectionMatchDialog>` alongside the existing `<MatchDialog>`:
```tsx
{collectionMatchTitle !== null && (
  <CollectionMatchDialog
    open
    onOpenChange={(open) => { if (!open) setCollectionMatchTitle(null) }}
    dirTitle={collectionMatchTitle}
    folderId={folderId}
    currentMatch={collectionMatches[collectionMatchTitle] ?? null}
  />
)}
```

- [ ] **Step 4: Typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 5: Lint**

```bash
npm run lint
```

Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add components/poster-card.tsx components/poster-grid.tsx
git commit -m "feat: wire up CollectionMatchDialog in PosterCard and PosterGrid"
```

---

## Verification

After all tasks are complete, manually verify:

1. Open a folder with both Plex-synced collections and inferred no-year dirs
2. Click the `⋯` menu on a **Plex-synced collection** → should show "Fix Match"
3. Click the `⋯` menu on an **unmatched inferred collection** → should show "Match Collection"
4. Click "Match Collection" → dialog opens with both sections showing "Not linked"
5. Search Plex → results appear; selecting one shows the badge; searching again does not clear the selection
6. Search TMDB → results appear; selecting one shows the badge
7. Click Remove on a linked item → badge disappears
8. Click Save → 204 returned, dialog closes, grid invalidates
9. Reopen the dialog → pre-populated with the saved values
10. On a Plex-linked collection, open dialog → verify members are stored (`collection_members` table)
