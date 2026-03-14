# Library Sync Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement Plex-first TMDB metadata sync with per-card match dialogs and a manual "Sync Now" trigger in Settings.

**Architecture:** A new Plex service layer (`lib/plex.ts`) builds a `dirName → tmdbId` map from Plex GUIDs; a sync engine (`lib/sync.ts`) runs a priority chain (Plex → embedded IDs → name search) for each poster directory. The match dialog (`components/match-dialog.tsx`) is updated to fetch and display rich previews via a new `GET /api/tmdb/details` endpoint.

**Tech Stack:** Next.js 15 App Router, TypeScript (strict), Drizzle ORM + SQLite, TanStack Query v5, shadcn/ui (radix-lyra), lucide-react, better-sqlite3, @tanstack/react-virtual

---

## Already Implemented — No Action Required

The following spec sections are **fully done**; workers must not recreate or modify them:
- `lib/tmdb.ts` (`searchMovies`, `searchTv`, `findByImdbId`, `getMovieDetails`, `getTvDetails`, error classes)
- `lib/utils.ts` `parseDirectoryTitle` (all four strategies)
- `lib/db.ts` FK pragma (`foreign_keys = ON` on line 14)
- `drizzle/migrations/0004_cynical_madame_masque.sql` (`media_items` + `poster_matches`)
- `lib/schema.ts` (`mediaItems`, `posterMatches` Drizzle tables)
- `app/api/tmdb/find/route.ts`, `app/api/tmdb/search/route.ts`
- `app/api/asset-folders/[id]/matches/route.ts` (GET, POST, DELETE)

---

## File Structure

**New files to create:**
| File | Responsibility |
|------|----------------|
| `lib/plex.ts` | Plex pagination + `dirName → tmdbId` GUID map builder |
| `lib/sync.ts` | `syncFolder` + `syncAllFolders` business logic (used by both sync routes) |
| `app/api/tmdb/details/route.ts` | `GET /api/tmdb/details` — returns TMDB preview without writing to DB |
| `app/api/asset-folders/[id]/sync/route.ts` | `POST /api/asset-folders/[id]/sync` — per-folder sync trigger |
| `app/api/sync/route.ts` | `POST /api/sync` — global sync trigger (calls `syncAllFolders`) |

**Files to modify:**
| File | Change |
|------|--------|
| `app/api/asset-folders/[id]/create-from-plex/route.ts` | Replace local `fetchAllItems` with `fetchPagedItems` from `lib/plex.ts` |
| `components/match-dialog.tsx` | Add `GET /api/tmdb/details` for rich auto-confirm previews (both `tmdb-id` and `imdb-id` strategies); show certification in card |
| `components/poster-grid.tsx` | Fix `isMatchEligible` gating to also show "Fix Match" for Plex-matched `'none'`-strategy dirs |
| `app/settings/page.tsx` | Replace "Coming soon" badge + disabled button with working "Sync Now" button |

---

## Chunk 1: Backend

### Task 1: Plex service layer (`lib/plex.ts`)

**Skills:** `nextjs-app-router-fundamentals`, `application-logging`

**Files:**
- Create: `lib/plex.ts`

- [ ] **Step 1: Load skills** — Read the `nextjs-app-router-fundamentals` skill and `application-logging` skill in full before proceeding.

- [ ] **Step 2: Create `lib/plex.ts`** with the following content:

```typescript
// lib/plex.ts
// Server-only module — never import in Client Components.
import { basename, dirname } from "path"
import { logger } from "@/lib/logger"

type PlexGuid = { id: string }

type PlexMetadata = {
  Guid?: PlexGuid[]
  Media?: Array<{ Part?: Array<{ file?: string }> }>
}

type PlexAllResponse = {
  MediaContainer: {
    totalSize: number
    Metadata?: PlexMetadata[]
  }
}

const PAGE_SIZE = 200

/**
 * Fetches one page from a Plex library section.
 * Includes `includeGuids=1` so callers can extract tmdb:// GUIDs.
 */
export async function fetchPagedItems(
  baseUrl: string,
  token: string,
  libraryKey: string,
  offset: number,
  pageSize: number
): Promise<{ items: Array<{ dirName: string; guids: string[] }>; total: number }> {
  const url = new URL(`${baseUrl}/library/sections/${libraryKey}/all`)
  url.searchParams.set("X-Plex-Container-Start", String(offset))
  url.searchParams.set("X-Plex-Container-Size", String(pageSize))
  url.searchParams.set("includeGuids", "1")

  const res = await fetch(url.toString(), {
    headers: { "X-Plex-Token": token, Accept: "application/json" },
    signal: AbortSignal.timeout(30000),
  })

  if (!res.ok) {
    throw new Error(`Plex returned HTTP ${res.status} for library ${libraryKey}`)
  }

  const data = (await res.json()) as PlexAllResponse
  const total = data.MediaContainer.totalSize
  const metadata = data.MediaContainer.Metadata ?? []

  const items = metadata.flatMap((item) => {
    const file = item.Media?.[0]?.Part?.[0]?.file
    if (!file) return []
    const dirName = basename(dirname(file))
    const guids = (item.Guid ?? []).map((g) => g.id)
    return [{ dirName, guids }]
  })

  return { items, total }
}

/**
 * Paginates all items across the given Plex library keys and returns a
 * `dirName → tmdbId` map built from `tmdb://` GUIDs.
 *
 * Returns an empty map immediately if baseUrl, token, or libraryKeys are absent.
 * Network errors propagate to the caller.
 */
export async function fetchPlexTmdbMap(
  baseUrl: string,
  token: string,
  libraryKeys: string[]
): Promise<Record<string, number>> {
  if (!baseUrl || !token || libraryKeys.length === 0) return {}

  const map: Record<string, number> = {}

  for (const key of libraryKeys) {
    let offset = 0
    let total = Infinity

    while (offset < total) {
      const { items, total: t } = await fetchPagedItems(baseUrl, token, key, offset, PAGE_SIZE)
      total = t

      for (const { dirName, guids } of items) {
        const tmdbGuid = guids.find((g) => g.startsWith("tmdb://"))
        if (!tmdbGuid) continue
        const tmdbId = parseInt(tmdbGuid.slice("tmdb://".length), 10)
        if (Number.isFinite(tmdbId)) map[dirName] = tmdbId
      }

      offset += items.length
      if (items.length === 0) break
    }
  }

  logger.info({ msg: "plex_tmdb_map_built", count: Object.keys(map).length })
  return map
}
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

Expected: no errors in `lib/plex.ts`

- [ ] **Step 4: Commit**

```bash
git add lib/plex.ts
git commit -m "feat: add Plex service layer (lib/plex.ts)"
```

---

### Task 2: Refactor `create-from-plex` route to use `lib/plex.ts`

**Skills:** `nextjs-app-router-fundamentals`

**Files:**
- Modify: `app/api/asset-folders/[id]/create-from-plex/route.ts`

- [ ] **Step 1: Load skills** — Read the `nextjs-app-router-fundamentals` skill in full before proceeding.

- [ ] **Step 2: Replace `create-from-plex/route.ts`** with this refactored version that uses `fetchPagedItems` from `lib/plex.ts` and removes the duplicated types and `fetchAllItems` function:

```typescript
export const dynamic = "force-dynamic"

import { NextResponse } from "next/server"
import { join } from "path"
import { mkdir } from "fs/promises"
import { getAssetFolderById, getSettings } from "@/lib/db"
import { parsePlexKeys } from "@/lib/schema"
import { fetchPagedItems } from "@/lib/plex"
import { logger } from "@/lib/logger"

const PAGE_SIZE = 200

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    const folder = getAssetFolderById(id)
    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
    if (libraryKeys.length === 0) {
      return NextResponse.json({ error: "No Plex libraries assigned" }, { status: 400 })
    }

    const settings = getSettings()
    if (!settings?.plexUrl || !settings.plexToken) {
      return NextResponse.json({ error: "Plex not configured" }, { status: 400 })
    }

    logger.info({ msg: "plex_create_started", folderId: id })

    const baseUrl = settings.plexUrl.replace(/\/+$/, "")
    const allNames: string[] = []

    for (const key of libraryKeys) {
      let offset = 0
      let total = Infinity

      while (offset < total) {
        const { items, total: t } = await fetchPagedItems(baseUrl, settings.plexToken, key, offset, PAGE_SIZE)
        total = t
        for (const { dirName } of items) allNames.push(dirName)
        offset += items.length
        if (items.length === 0) break
      }
    }

    const uniqueNames = [...new Set(allNames)]

    let created = 0
    let skipped = 0

    for (const name of uniqueNames) {
      const dirPath = join(folder.path, name)
      try {
        await mkdir(dirPath, { recursive: false })
        created++
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code
        if (code === "EEXIST") {
          skipped++
        } else {
          throw err
        }
      }
    }

    logger.info({ msg: "plex_create_completed", folderId: id, created, skipped })
    return NextResponse.json({ created, skipped })
  } catch (err) {
    logger.error({ msg: "plex_create_failed", folderId: id, err: err instanceof Error ? err.message : String(err) })
    const message = err instanceof Error ? err.message : "Failed to create folders"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

Expected: no errors

- [ ] **Step 4: Manual smoke test** — Open the asset folder page for a folder that has Plex libraries assigned. Use "Create from Plex" and verify it still creates directories as before.

- [ ] **Step 5: Commit**

```bash
git add app/api/asset-folders/\[id\]/create-from-plex/route.ts
git commit -m "refactor: create-from-plex uses shared fetchPagedItems from lib/plex"
```

---

### Task 3: TMDB details endpoint (`GET /api/tmdb/details`)

**Skills:** `nextjs-app-router-fundamentals`

**Files:**
- Create: `app/api/tmdb/details/route.ts`

- [ ] **Step 1: Load skills** — Read the `nextjs-app-router-fundamentals` skill in full before proceeding.

- [ ] **Step 2: Create `app/api/tmdb/details/route.ts`**:

```typescript
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { getMovieDetails, getTvDetails, TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const idRaw = searchParams.get("id")
  const type = searchParams.get("type")

  if (!idRaw || !type) {
    return NextResponse.json({ error: "Missing required params: id, type" }, { status: 400 })
  }
  if (type !== "movie" && type !== "tv") {
    return NextResponse.json({ error: "type must be movie or tv" }, { status: 400 })
  }

  const tmdbId = parseInt(idRaw, 10)
  if (!Number.isFinite(tmdbId) || tmdbId <= 0) {
    return NextResponse.json({ error: "id must be a positive integer" }, { status: 400 })
  }

  try {
    const settings = getSettings()
    const apiKey = settings?.tmdbApiKey ?? ""
    const details = type === "movie"
      ? await getMovieDetails(tmdbId, apiKey)
      : await getTvDetails(tmdbId, apiKey)

    return NextResponse.json({
      tmdbId: details.tmdbId,
      mediaType: details.mediaType,
      title: details.title,
      year: details.year,
      overview: details.overview,
      posterPath: details.posterPath,
      certification: details.certification,
      voteAverage: details.voteAverage,
    })
  } catch (err) {
    if (err instanceof TmdbConfigError) {
      return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
    }
    if (err instanceof TmdbUpstreamError) {
      if (err.notFound) return NextResponse.json({ error: "TMDB ID not found" }, { status: 400 })
      return NextResponse.json({ error: "TMDB API error" }, { status: 502 })
    }
    throw err
  }
}
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

- [ ] **Step 4: Manual smoke test** — With dev server running, visit: `http://localhost:5174/api/tmdb/details?id=27205&type=movie` (Inception). Should return JSON with `title: "Inception"`, `certification: "PG-13"`, `voteAverage`, `posterPath`, etc.

- [ ] **Step 5: Error cases** — Test:
  - `/api/tmdb/details` (no params) → 400 `"Missing required params: id, type"`
  - `/api/tmdb/details?id=abc&type=movie` → 400 `"id must be a positive integer"`
  - `/api/tmdb/details?id=99999999&type=movie` → 400 `"TMDB ID not found"`

- [ ] **Step 6: Commit**

```bash
git add app/api/tmdb/details/route.ts
git commit -m "feat: add GET /api/tmdb/details endpoint"
```

---

### Task 4: Sync engine (`lib/sync.ts`) + per-folder sync route

**Skills:** `nextjs-app-router-fundamentals`, `drizzle-orm`, `application-logging`

**Files:**
- Create: `lib/sync.ts`
- Create: `app/api/asset-folders/[id]/sync/route.ts`

- [ ] **Step 1: Load skills** — Read the `nextjs-app-router-fundamentals`, `drizzle-orm`, and `application-logging` skills in full before proceeding.

- [ ] **Step 2: Create `lib/sync.ts`**:

```typescript
// lib/sync.ts
// Server-only module — never import in Client Components.
import { readdirSync } from "fs"
import { eq } from "drizzle-orm"
import { db, getAssetFolderById, getSettings } from "@/lib/db"
import { assetFolders, mediaItems, posterMatches, parsePlexKeys } from "@/lib/schema"
import { fetchPlexTmdbMap } from "@/lib/plex"
import { parseDirectoryTitle } from "@/lib/utils"
import {
  findByImdbId,
  searchMovies,
  searchTv,
  getMovieDetails,
  getTvDetails,
  TmdbConfigError,
} from "@/lib/tmdb"
import { logger } from "@/lib/logger"

export { TmdbConfigError } from "@/lib/tmdb"

export type SyncError = { title: string; reason: string }

export type FolderSyncResult = {
  matched: number
  skipped: number
  errors: SyncError[]
}

export type GlobalSyncResult = {
  total: number
  matched: number
  skipped: number
  errors: (SyncError & { folderId: string })[]
}

/**
 * Syncs all unmatched poster directories in one asset folder against TMDB.
 * Priority chain: Plex GUID → embedded tmdb-id → embedded imdb-id → title+year search → skip.
 *
 * Throws `TmdbConfigError` if no TMDB API key is configured.
 * Throws if the folder is not found.
 */
export async function syncFolder(
  folderId: string,
  force: boolean
): Promise<FolderSyncResult> {
  const folder = getAssetFolderById(folderId)
  if (!folder) throw new Error(`Folder not found: ${folderId}`)

  const settings = getSettings()
  const apiKey = settings?.tmdbApiKey ?? ""
  if (!apiKey) throw new TmdbConfigError()

  const mediaType = folder.type as "movie" | "tv"

  // Collect all subdirectory names from disk
  const allTitles = readdirSync(folder.path, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)

  // Get already-matched titles
  const existingRows = db
    .select({ title: posterMatches.title })
    .from(posterMatches)
    .where(eq(posterMatches.folderId, folderId))
    .all()
  const matchedSet = new Set(existingRows.map((r) => r.title))

  const targets = force
    ? allTitles
    : allTitles.filter((t) => !matchedSet.has(t))

  // Build Plex TMDB map — best-effort; failure is non-fatal
  const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
  let plexMap: Record<string, number> = {}
  if (libraryKeys.length > 0 && settings?.plexUrl && settings.plexToken) {
    try {
      plexMap = await fetchPlexTmdbMap(
        settings.plexUrl.replace(/\/+$/, ""),
        settings.plexToken,
        libraryKeys
      )
    } catch (err) {
      logger.warn({
        msg: "plex_map_fetch_failed",
        folderId,
        err: err instanceof Error ? err.message : String(err),
      })
      // Non-fatal: fall through to name-based strategies for all dirs
    }
  }

  let matched = 0
  let skipped = 0
  const errors: SyncError[] = []

  for (const title of targets) {
    let resolvedTmdbId: number | null = null
    const parsed = parseDirectoryTitle(title)

    try {
      // Priority 1: Plex GUID
      if (plexMap[title] != null) {
        resolvedTmdbId = plexMap[title]!
      }
      // Priority 2: embedded tmdb-id
      else if (parsed.strategy === "tmdb-id") {
        resolvedTmdbId = parsed.tmdbId
      }
      // Priority 3: embedded imdb-id
      else if (parsed.strategy === "imdb-id") {
        const found = await findByImdbId(parsed.imdbId, mediaType, apiKey)
        resolvedTmdbId = found.tmdbId
      }
      // Priority 4: title+year search (auto-pick top result)
      else if (parsed.strategy === "search") {
        const results = mediaType === "movie"
          ? await searchMovies(parsed.title, parsed.year, apiKey)
          : await searchTv(parsed.title, parsed.year, apiKey)
        if (results.length === 0) {
          skipped++
          continue
        }
        resolvedTmdbId = results[0]!.tmdbId
      }
      // Priority 5: skip
      else {
        skipped++
        continue
      }

      // Fetch full details + persist
      const details = mediaType === "movie"
        ? await getMovieDetails(resolvedTmdbId!, apiKey)
        : await getTvDetails(resolvedTmdbId!, apiKey)

      const now = Date.now()
      db.transaction((tx) => {
        tx.insert(mediaItems)
          .values({ ...details, syncedAt: now })
          .onConflictDoUpdate({
            target: [mediaItems.tmdbId, mediaItems.mediaType],
            set: { ...details, syncedAt: now },
          })
          .run()

        tx.insert(posterMatches)
          .values({ folderId, title, tmdbId: resolvedTmdbId!, mediaType, matchedAt: now })
          .onConflictDoUpdate({
            target: [posterMatches.folderId, posterMatches.title],
            set: { tmdbId: resolvedTmdbId!, mediaType, matchedAt: now },
          })
          .run()
      })

      matched++
      logger.info({ msg: "dir_synced", folderId, title, tmdbId: resolvedTmdbId })
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      errors.push({ title, reason })
      logger.error({ msg: "dir_sync_failed", folderId, title, reason })
    }
  }

  return { matched, skipped, errors }
}

/**
 * Syncs all registered asset folders sequentially.
 * Throws `TmdbConfigError` if no TMDB API key is set.
 */
export async function syncAllFolders(force: boolean): Promise<GlobalSyncResult> {
  const settings = getSettings()
  if (!settings?.tmdbApiKey) throw new TmdbConfigError()

  const folders = db.select({ id: assetFolders.id }).from(assetFolders).all()

  let totalMatched = 0
  let totalSkipped = 0
  const allErrors: (SyncError & { folderId: string })[] = []

  for (const { id } of folders) {
    try {
      const result = await syncFolder(id, force)
      totalMatched += result.matched
      totalSkipped += result.skipped
      allErrors.push(...result.errors.map((e) => ({ ...e, folderId: id })))
    } catch (err) {
      // Folder-level failure (not dir-level) — use sentinel title "__folder__"
      const reason = err instanceof Error ? err.message : String(err)
      allErrors.push({ folderId: id, title: "__folder__", reason })
      logger.error({ msg: "folder_sync_failed", folderId: id, reason })
    }
  }

  return {
    total: folders.length,
    matched: totalMatched,
    skipped: totalSkipped,
    errors: allErrors,
  }
}
```

- [ ] **Step 3: Create `app/api/asset-folders/[id]/sync/route.ts`**:

```typescript
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getAssetFolderById, getSettings } from "@/lib/db"
import { syncFolder, TmdbConfigError } from "@/lib/sync"
import { logger } from "@/lib/logger"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const { searchParams } = new URL(request.url)
  const force = searchParams.get("force") === "true"

  const folder = getAssetFolderById(id)
  if (!folder) return NextResponse.json({ error: "Not found" }, { status: 404 })

  const settings = getSettings()
  if (!settings?.tmdbApiKey) {
    return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
  }

  try {
    logger.info({ msg: "folder_sync_started", folderId: id, force })
    const result = await syncFolder(id, force)
    logger.info({ msg: "folder_sync_completed", folderId: id, ...result })
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof TmdbConfigError) {
      return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
    }
    logger.error({
      msg: "folder_sync_error",
      folderId: id,
      err: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
```

- [ ] **Step 4: Typecheck**

```bash
npm run typecheck
```

Expected: no errors

- [ ] **Step 5: Manual smoke test** — With dev server running, call the per-folder sync:

```bash
# Replace FOLDER_ID with a real ID visible in the URL when browsing a folder
curl -X POST http://localhost:5174/api/asset-folders/FOLDER_ID/sync
```

Expected: JSON `{ matched: N, skipped: N, errors: [] }`. Navigate to the poster grid and reload — matched dirs should show "Fix Match" in their `⋯` menu.

- [ ] **Step 6: Commit**

```bash
git add lib/sync.ts app/api/asset-folders/\[id\]/sync/route.ts
git commit -m "feat: add sync engine (lib/sync.ts) and per-folder sync route"
```

---

### Task 5: Global sync route (`POST /api/sync`)

**Skills:** `nextjs-app-router-fundamentals`, `drizzle-orm`, `application-logging`

**Files:**
- Create: `app/api/sync/route.ts`

- [ ] **Step 1: Load skills** — Read the `nextjs-app-router-fundamentals`, `drizzle-orm`, and `application-logging` skills in full before proceeding.

- [ ] **Step 2: Create `app/api/sync/route.ts`**:

```typescript
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { syncAllFolders, TmdbConfigError } from "@/lib/sync"
import { logger } from "@/lib/logger"

export async function POST(request: Request) {
  const { searchParams } = new URL(request.url)
  const force = searchParams.get("force") === "true"

  const settings = getSettings()
  if (!settings?.tmdbApiKey) {
    return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
  }

  try {
    logger.info({ msg: "global_sync_started", force })
    const result = await syncAllFolders(force)
    logger.info({ msg: "global_sync_completed", ...result })
    return NextResponse.json(result)
  } catch (err) {
    if (err instanceof TmdbConfigError) {
      return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
    }
    logger.error({
      msg: "global_sync_error",
      err: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

- [ ] **Step 4: Manual smoke test**

```bash
curl -X POST http://localhost:5174/api/sync
```

Expected: `{ total: N, matched: N, skipped: N, errors: [] }` where `total` is the number of registered asset folders.

- [ ] **Step 5: Commit**

```bash
git add app/api/sync/route.ts
git commit -m "feat: add global sync route (POST /api/sync)"
```

---

## Chunk 2: Frontend

### Task 6: Update match dialog for rich auto-confirm previews

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Modify: `components/match-dialog.tsx`

- [ ] **Step 1: Load skills** — Read the `shadcn` skill and `tanstack-query` skill in full before proceeding.

- [ ] **Step 2: Add `TmdbPreviewDetails` type and `fetchDetails` helper**

Add these right after the existing `type MatchResult = { ... }` block in `match-dialog.tsx`:

```typescript
type TmdbPreviewDetails = {
  tmdbId: number
  mediaType: "movie" | "tv"
  title: string
  year: number | null
  certification: string | null
  posterPath: string | null
  voteAverage: number
}

async function fetchDetails(tmdbId: number, type: string): Promise<TmdbPreviewDetails> {
  const params = new URLSearchParams({ id: String(tmdbId), type })
  const res = await fetch(`/api/tmdb/details?${params.toString()}`)
  if (!res.ok) throw new Error("Details fetch failed")
  return res.json() as Promise<TmdbPreviewDetails>
}
```

- [ ] **Step 3: Add two new `useQuery` calls for details**

Add these directly after the existing `imdbQuery` declaration inside `MatchDialog`:

```typescript
// tmdb-id details query (auto-confirm, tmdb-id strategy only)
const tmdbIdDetailsQuery = useQuery({
  queryKey: [
    "tmdb-details",
    parsedTitle.strategy === "tmdb-id" ? parsedTitle.tmdbId : null,
    folderType,
  ],
  queryFn: () =>
    parsedTitle.strategy === "tmdb-id"
      ? fetchDetails(parsedTitle.tmdbId, folderType)
      : Promise.reject(new Error("not tmdb-id")),
  enabled: open && mode === "auto-confirm" && parsedTitle.strategy === "tmdb-id",
  retry: false,
})

// imdb-id details query — runs after imdbQuery resolves, fetches certification
const imdbDetailsQuery = useQuery({
  queryKey: [
    "tmdb-details",
    imdbQuery.data?.tmdbId ?? null,
    folderType,
  ],
  queryFn: () =>
    imdbQuery.data
      ? fetchDetails(imdbQuery.data.tmdbId, folderType)
      : Promise.reject(new Error("no imdb result")),
  enabled:
    open &&
    mode === "auto-confirm" &&
    parsedTitle.strategy === "imdb-id" &&
    !!imdbQuery.data,
  retry: false,
})
```

- [ ] **Step 4: Replace `autoConfirmResult` declaration**

Find and replace this block (the one that creates a placeholder for `tmdb-id`):

```typescript
// For tmdb-id auto-confirm: we know the ID, show minimal card (POST fetches full details)
const autoConfirmResult: TmdbResult | null =
  parsedTitle.strategy === "imdb-id" && imdbQuery.data
    ? imdbQuery.data
    : parsedTitle.strategy === "tmdb-id"
      ? {
          tmdbId: parsedTitle.tmdbId,
          mediaType: folderType,
          title: dirTitle,
          year: null,
          posterPath: null,
          voteAverage: 0,
        }
      : null
```

With:

```typescript
const autoConfirmResult: TmdbPreviewDetails | null =
  parsedTitle.strategy === "tmdb-id"
    ? (tmdbIdDetailsQuery.data ?? null)
    : parsedTitle.strategy === "imdb-id"
      ? (imdbDetailsQuery.data ?? null)
      : null

const isAutoConfirmLoading =
  (parsedTitle.strategy === "tmdb-id" && tmdbIdDetailsQuery.isLoading) ||
  (parsedTitle.strategy === "imdb-id" &&
    (imdbQuery.isLoading || (!!imdbQuery.data && imdbDetailsQuery.isLoading)))

const isAutoConfirmError =
  (parsedTitle.strategy === "tmdb-id" && tmdbIdDetailsQuery.isError) ||
  (parsedTitle.strategy === "imdb-id" && (imdbQuery.isError || imdbDetailsQuery.isError))
```

- [ ] **Step 5: Widen `matchMutation` type**

Change `mutationFn: (result: TmdbResult) =>` to `mutationFn: (result: { tmdbId: number; mediaType: "movie" | "tv" }) =>`.

This allows both `TmdbResult` (from search) and `TmdbPreviewDetails` (from auto-confirm) to be passed without a type error.

- [ ] **Step 5b: Add error-fallback `useEffect`** — Spec §6b requires that on failure, a toast fires and the dialog falls back to search mode. Add this effect directly after the `isAutoConfirmError` computed booleans (from Step 4):

```typescript
// On auto-confirm error: toast + redirect to search (spec §6b)
React.useEffect(() => {
  if (!isAutoConfirmError) return
  toast.error("Could not resolve ID — try searching instead")
  setMode("search")
}, [isAutoConfirmError]) // eslint-disable-line react-hooks/exhaustive-deps
```

- [ ] **Step 6: Replace the auto-confirm JSX block**

Replace the entire `{mode === "auto-confirm" && ( ... )}` section with:

```tsx
{mode === "auto-confirm" && (
  <div className="flex flex-col gap-4">
    {isAutoConfirmLoading ? (
      <div className="flex items-center gap-3 rounded-md border p-3">
        <Skeleton className="h-20 w-[53px] shrink-0 rounded" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      </div>
    ) : autoConfirmResult ? (
      <div className="flex items-center gap-3 rounded-md border p-3">
        <PosterThumb posterPath={autoConfirmResult.posterPath} title={autoConfirmResult.title} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{autoConfirmResult.title}</p>
          <p className="text-xs text-muted-foreground">
            {autoConfirmResult.year ?? "Unknown year"}
            {autoConfirmResult.certification ? ` · ${autoConfirmResult.certification}` : ""}
            {" · ★ "}
            {autoConfirmResult.voteAverage.toFixed(1)}
          </p>
        </div>
      </div>
    ) : null}
    <div className="flex justify-end gap-2">
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setMode("search")}
        disabled={isPending || isAutoConfirmLoading}
      >
        Search instead
      </Button>
      <Button
        size="sm"
        onClick={() => autoConfirmResult && matchMutation.mutate(autoConfirmResult)}
        disabled={isPending || !autoConfirmResult || isAutoConfirmLoading}
      >
        {matchMutation.isPending ? "Saving…" : "Confirm match"}
      </Button>
    </div>
  </div>
)}
```

- [ ] **Step 7: Typecheck**

```bash
npm run typecheck
```

- [ ] **Step 8: Manual test** — Open the poster grid for a folder that has a dir with a `tmdb-XXXXX` token in its name. Click `⋯ → Match`. Verify the preview card loads the correct poster, title, year, certification, and rating (not just the dir name with null values). Do the same for an `imdb-ttXXXXX` dir — check the network tab to confirm both `/api/tmdb/find` and `/api/tmdb/details` are called. Confirm the match saves and closes the dialog.

- [ ] **Step 9: Commit**

```bash
git add components/match-dialog.tsx
git commit -m "feat: match dialog fetches rich preview via GET /api/tmdb/details"
```

---

### Task 7: Fix `isMatchEligible` gating in `poster-grid.tsx`

**Skills:** `shadcn`

**Files:**
- Modify: `components/poster-grid.tsx`

- [ ] **Step 1: Load skills** — Read the `shadcn` skill in full before proceeding.

- [ ] **Step 2: Update `isMatchEligible` prop**

Find this line inside the `<PosterCard>` render in `poster-grid.tsx`:

```tsx
isMatchEligible={parseDirectoryTitle(poster.title).strategy !== "none"}
```

Replace with:

```tsx
isMatchEligible={parseDirectoryTitle(poster.title).strategy !== "none" || (poster.title in matches)}
```

This ensures dirs auto-matched by the Plex sync (strategy `'none'` from the folder name, but present in `poster_matches`) show "Fix Match" in the dropdown.

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck
```

- [ ] **Step 4: Commit**

```bash
git add components/poster-grid.tsx
git commit -m "fix: show Fix Match for Plex-matched dirs regardless of parseDirectoryTitle strategy"
```

---

### Task 8: Settings — Library Sync card (Sync Now button)

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Modify: `app/settings/page.tsx`

- [ ] **Step 1: Load skills** — Read the `shadcn` skill and `tanstack-query` skill in full before proceeding.

- [ ] **Step 2: Add `SyncResult` type and `triggerSync` helper**

Add these below the existing `clearCache` function near the top of `settings/page.tsx`:

```typescript
type SyncResult = { total: number; matched: number; skipped: number; errors: unknown[] }

async function triggerSync(): Promise<SyncResult> {
  const res = await fetch("/api/sync", { method: "POST" })
  if (!res.ok) throw new Error("Sync failed")
  return res.json() as Promise<SyncResult>
}
```

- [ ] **Step 3: Add `syncMutation` inside `SettingsPage`**

Add this mutation alongside the existing `clearMutation` in the `SettingsPage` component body:

```typescript
const syncMutation = useMutation({
  mutationFn: triggerSync,
  onSuccess: (data) => {
    toast.success(
      `Synced ${data.matched} title${data.matched === 1 ? "" : "s"} across ${data.total} folder${data.total === 1 ? "" : "s"}`
    )
    void qc.invalidateQueries({ queryKey: ["matches"] })
  },
  onError: () => {
    toast.error("Sync failed — check your TMDB API key")
  },
})
```

- [ ] **Step 4: Replace the Library Sync card**

Find this block (lines approximately 412–431):

```tsx
{/* Library Sync */}
<Card>
  <CardHeader>
    <CardTitle className="flex items-center gap-2">
      <RefreshCw className="size-4" aria-hidden="true" />
      Library Sync
    </CardTitle>
    <CardDescription>
      Automatically fetch metadata from TMDB for each movie and TV show in your library on a scheduled basis.
    </CardDescription>
    <CardAction>
      <Badge variant="secondary">Coming soon</Badge>
    </CardAction>
  </CardHeader>
  <CardContent>
    <Button variant="outline" size="sm" disabled>
      Configure Schedule
    </Button>
  </CardContent>
</Card>
```

Replace with:

```tsx
{/* Library Sync */}
<Card>
  <CardHeader>
    <CardTitle className="flex items-center gap-2">
      <RefreshCw className="size-4" aria-hidden="true" />
      Library Sync
    </CardTitle>
    <CardDescription>
      Match each poster directory to a TMDB record automatically. Uses Plex GUIDs when available,
      then falls back to embedded IDs and title search.
    </CardDescription>
  </CardHeader>
  <CardContent className="flex flex-col gap-3">
    <div>
      <Button
        variant="outline"
        size="sm"
        disabled={syncMutation.isPending}
        onClick={() => syncMutation.mutate()}
      >
        {syncMutation.isPending ? "Syncing…" : "Sync Now"}
      </Button>
    </div>
    <p className="text-xs text-muted-foreground">Scheduled sync: coming soon.</p>
  </CardContent>
</Card>
```

- [ ] **Step 5: Remove unused imports**

Check whether `Badge` **and `CardAction`** are used anywhere else in `settings/page.tsx`. If not, remove each one from the import at the top of the file.

- [ ] **Step 6: Typecheck**

```bash
npm run typecheck
```

- [ ] **Step 7: Manual test** — Navigate to Settings → Library Sync. Click "Sync Now":
  - Button shows "Syncing…" while in flight
  - On success: `"Synced X titles across Y folders"` toast appears
  - After success: navigate to a poster grid, reload — matched cards show "Fix Match"
  - Remove TMDB key, retry → `"Sync failed — check your TMDB API key"` toast; restore key

- [ ] **Step 8: Commit**

```bash
git add app/settings/page.tsx
git commit -m "feat: Library Sync card — Sync Now button wired to POST /api/sync"
```

---

## Done

All 8 tasks complete. The full sync pipeline is operational:

1. **`lib/plex.ts`** — shared Plex pagination with GUID extraction
2. **Refactored `create-from-plex`** — uses shared `fetchPagedItems`
3. **`GET /api/tmdb/details`** — returns preview data without writing to DB
4. **`lib/sync.ts`** + **`POST /api/asset-folders/[id]/sync`** — Plex-first sync engine
5. **`POST /api/sync`** — global one-click sync for all folders
6. **Match dialog** — rich auto-confirm previews with certification
7. **Poster grid** — Fix Match shown for Plex-matched `'none'`-strategy dirs
8. **Settings** — Sync Now button wired to `POST /api/sync`
