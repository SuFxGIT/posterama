# Posters API Async I/O Optimisation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace blocking synchronous filesystem calls in the `/api/asset-folders/[id]/posters` route with async equivalents and parallel execution, eliminating the 17s+ event loop freeze on large folders.

**Architecture:** Single-file change to `app/api/asset-folders/[id]/posters/route.ts`. The outer `readdir` and DB queries remain sequential (correct order dependency). Per-directory work (inner `readdir` + `stat`) moves into a `Promise.all` so all directories are processed concurrently. Two I/O calls per directory (readdir + stat) regardless of whether a poster exists.

**Tech Stack:** Node.js `fs/promises` (`readdir`, `stat`), TypeScript, Next.js App Router route handler.

**Spec:** `docs/superpowers/specs/2026-04-18-posters-api-async-io.md`

---

## Files

| File | Action |
|------|--------|
| `app/api/asset-folders/[id]/posters/route.ts` | Modify — replace sync fs with async, add `Promise.all` |

---

### Task 1: Rewrite posters route with async I/O

**Skills:** none

**Files:**
- Modify: `app/api/asset-folders/[id]/posters/route.ts`

- [ ] **Step 1: Read the current file in full**

  Open `app/api/asset-folders/[id]/posters/route.ts` and read it completely before touching anything. Understand the existing logic flow — DB queries, match map, collection set, per-entry mapping, sort.

- [ ] **Step 2: Replace the route with the async implementation**

  Replace the entire file contents with the following:

  ```ts
  export const dynamic = "force-dynamic"
  import { NextResponse } from "next/server"
  import { readdir, stat } from "fs/promises"
  import { join } from "path"
  import { and, eq } from "drizzle-orm"
  import { db, getAssetFolderById } from "@/lib/db"
  import { POSTER_FILENAMES } from "@/lib/posters"
  import type { PosterItem } from "@/lib/posters"
  import { mediaItems, posterMatches, plexCollections } from "@/lib/schema"
  import { parseDirectoryTitle } from "@/lib/utils"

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

      const entries = await readdir(folder.path, { withFileTypes: true })

      const matchRows = db
        .select({
          dirTitle: posterMatches.title,
          mediaTitle: mediaItems.title,
          year: mediaItems.year,
        })
        .from(posterMatches)
        .innerJoin(
          mediaItems,
          and(
            eq(posterMatches.tmdbId, mediaItems.tmdbId),
            eq(posterMatches.mediaType, mediaItems.mediaType)
          )
        )
        .where(eq(posterMatches.folderId, id))
        .all()

      const matchMap = new Map(matchRows.map((r) => [r.dirTitle, r]))

      const collectionRows = db
        .select({ title: plexCollections.title })
        .from(plexCollections)
        .where(eq(plexCollections.folderId, id))
        .all()

      const collectionSet = new Set(collectionRows.map((r) => r.title))

      const posters = (
        await Promise.all(
          entries
            .filter((e) => e.isDirectory())
            .map(async (e): Promise<PosterItem | null> => {
              const dirPath = join(folder.path, e.name)

              // 1 readdir (names only) — find poster file in-memory
              let files: string[] = []
              try {
                files = await readdir(dirPath)
              } catch {
                return null // directory vanished between outer readdir and now
              }
              const posterFile = POSTER_FILENAMES.find((n) => files.includes(n))

              // 1 stat for mtime — on poster file if present, directory otherwise
              const statTarget = posterFile ? join(dirPath, posterFile) : dirPath
              let mtime: number
              try {
                mtime = (await stat(statTarget)).mtimeMs
              } catch {
                return null // file/dir vanished between readdir and stat
              }

              const match = matchMap.get(e.name)
              const isPlexCollection = collectionSet.has(e.name)
              const parsed = parseDirectoryTitle(e.name)
              const isCollection = isPlexCollection || parsed.strategy === "none"
              let displayTitle: string
              let year: number | null
              let isMatched: boolean

              if (isPlexCollection) {
                displayTitle = e.name
                year = null
                isMatched = true
              } else if (match) {
                displayTitle = match.mediaTitle
                year = match.year
                isMatched = true
              } else {
                displayTitle = parsed.strategy === "search" ? parsed.title : e.name
                year = parsed.strategy === "search" ? parsed.year : null
                isMatched = false
              }

              return {
                dirTitle: e.name,
                displayTitle,
                year,
                isMatched,
                isCollection,
                thumbUrl: `/api/asset-folders/${id}/thumb/${encodeURIComponent(e.name)}?v=${mtime}`,
                hasPoster: !!posterFile,
                modifiedAt: mtime,
              } satisfies PosterItem
            })
        )
      ).filter((p): p is PosterItem => p !== null)
        .sort((a, b) => a.dirTitle.localeCompare(b.dirTitle))

      return NextResponse.json(posters)
    } catch {
      return NextResponse.json({ error: "Failed to list posters" }, { status: 500 })
    }
  }
  ```

- [ ] **Step 3: Verify no sync fs imports remain**

  Run:
  ```bash
  grep -n 'existsSync\|statSync\|readdirSync' app/api/asset-folders/\[id\]/posters/route.ts
  ```
  Expected: **no output** (empty result).

- [ ] **Step 4: Typecheck**

  Run:
  ```bash
  npm run typecheck 2>&1 | tail -20
  ```
  Expected: `tsc --noEmit` exits with no errors.

- [ ] **Step 5: Run tests**

  Run:
  ```bash
  npm test 2>&1 | tail -30
  ```
  Expected: all existing tests pass (161+). No new tests needed — this is a pure performance refactor with unchanged external behaviour and response shape.

- [ ] **Step 6: Commit**

  ```bash
  git add app/api/asset-folders/\[id\]/posters/route.ts
  git commit -m "perf: async I/O in posters route — Promise.all + readdir-per-subdir"
  ```

---

## Manual Verification (after deploy)

1. Open a large asset folder (thousands of items). Page load should complete in **<3s** (was 17s+).
2. Check network panel: `/matches` and `/collections` should respond in **<500ms** concurrently — no longer queuing behind `/posters`.
3. Open a folder with no posters yet (empty dirs). Should load just as fast — confirm no degradation vs. step 1.
4. Confirm thumbnail URLs still include the `?v=<mtime>` cache-bust param and thumbnails render correctly.
