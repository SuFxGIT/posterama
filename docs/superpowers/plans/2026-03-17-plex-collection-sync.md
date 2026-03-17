# Plex Collection Sync Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Plex Collection Sync scheduled task that auto-matches collection directories via Plex GUIDs + TMDB, links their member movies, and extends the match dialog with collection search.

**Architecture:** Six independent chunks landed in order: schema migration → TMDB functions → Plex API (with DRY fix) → upsert extension + match route DRY fix → sync task + registration → search API + match dialog. Each chunk is fully typechecked before committing.

**Tech Stack:** TypeScript (strict), Drizzle ORM + SQLite, Next.js App Router, TanStack Query, shadcn/ui

---

## File Structure

| File | Action | Responsibility |
|------|--------|---------------|
| `lib/schema.ts` | Modify | Add `"collection"` to mediaType enums; add `collectionTmdbId` column |
| `drizzle/migrations/0009_collection_sync.sql` | Create | SQL migration for `collection_tmdb_id` column |
| `lib/tmdb.ts` | Modify | Add `TmdbCollectionDetails`, `TmdbCollectionPart`, `getCollectionDetails`, `searchCollections` |
| `lib/plex.ts` | Modify | Extract `parseTmdbGuid` helper (DRY fix); add `fetchPlexCollections` |
| `lib/sync.ts` | Modify | Extend `upsertMediaAndMatch` to accept `TmdbCollectionDetails` and optional `collectionTmdbId` |
| `lib/validators.ts` | Modify | Add `matchMediaTypeSchema`; use it in `matchPosterSchema` instead of `assetFolderTypeSchema` |
| `app/api/asset-folders/[id]/matches/route.ts` | Modify | Add collection branch; replace inline transaction with `upsertMediaAndMatch` (DRY fix) |
| `lib/plex-collection-sync.ts` | Create | `plexCollectionSync` task handler |
| `lib/scheduler.ts` | Modify | Register `"plex-collection-sync"` in `TASK_HANDLERS` |
| `lib/db.ts` | Modify | Seed `"plex-collection-sync"` task row |
| `app/schedule/page.tsx` | Modify | Add task description string |
| `app/api/tmdb/search/route.ts` | Modify | Handle `type=collection` → `searchCollections` |
| `components/match-dialog.tsx` | Modify | Collection search when `currentMatch?.mediaType === "collection"`; hide year/vote row for collections |
| `app/(main)/asset-folders/[id]/page.tsx` (or equivalent `MatchEntry` definition) | Verify | `MatchEntry.mediaType` must include `"collection"` |

---

## Chunk 1: Schema + Migration

### Task 1: Schema changes and SQL migration

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/schema.ts:7,37,76`
- Modify: `lib/schema.ts:68-81`
- Create: `drizzle/migrations/0009_collection_sync.sql`

- [ ] **Step 1: Load skills** — Read the `drizzle-orm` skill in full before proceeding.

- [ ] **Step 2: Add `"collection"` to `mediaItems.mediaType` enum in `lib/schema.ts`**

  Change line 37:
  ```ts
  // Before
  mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
  // After
  mediaType: text("media_type", { enum: ["movie", "tv", "collection"] }).notNull(),
  ```

- [ ] **Step 3: Add `"collection"` to `posterMatches.mediaType` enum in `lib/schema.ts`**

  Change line 76:
  ```ts
  // Before
  mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
  // After
  mediaType: text("media_type", { enum: ["movie", "tv", "collection"] }).notNull(),
  ```

- [ ] **Step 4: Add `collectionTmdbId` column to `posterMatches` in `lib/schema.ts`**

  After line 77 (the `matchSource` field), add:
  ```ts
  collectionTmdbId: integer("collection_tmdb_id"),
  ```
  The full `posterMatches` table definition becomes:
  ```ts
  export const posterMatches = sqliteTable(
    "poster_matches",
    {
      folderId: text("folder_id")
        .notNull()
        .references(() => assetFolders.id, { onDelete: "cascade" }),
      title: text("title").notNull(),
      tmdbId: integer("tmdb_id").notNull(),
      mediaType: text("media_type", { enum: ["movie", "tv", "collection"] }).notNull(),
      matchSource: text("match_source", { enum: ["plex", "tmdb-id", "imdb-id", "search", "manual"] }),
      matchedAt: integer("matched_at").notNull().default(sql`(unixepoch() * 1000)`),
      collectionTmdbId: integer("collection_tmdb_id"),
    },
    (table) => [primaryKey({ columns: [table.folderId, table.title] })]
  )
  ```

- [ ] **Step 5: Create the migration file**

  Create `drizzle/migrations/0009_collection_sync.sql`:
  ```sql
  ALTER TABLE poster_matches ADD COLUMN collection_tmdb_id INTEGER;
  ```

- [ ] **Step 6: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: zero errors.

- [ ] **Step 7: Commit**

  ```bash
  git add lib/schema.ts drizzle/migrations/0009_collection_sync.sql
  git commit -m "feat: add collection mediaType and collectionTmdbId to schema"
  ```

---

## Chunk 2: TMDB Additions

### Task 2: Add collection types and functions to `lib/tmdb.ts`

**Skills:** `none`

**Files:**
- Modify: `lib/tmdb.ts` (append after line 289)

- [ ] **Step 1: Add `TmdbCollectionDetails` and `TmdbCollectionPart` types**

  Append after the existing `TmdbTvDetails` type (after line 83):
  ```ts
  export type TmdbCollectionPart = {
    tmdbId: number
    title: string
    year: number | null    // null if release_date is absent
    posterPath: string | null
    genreIds: number[]     // raw TMDB genre IDs; names resolved via future genre cache
    voteAverage: number
  }

  export type TmdbCollectionDetails = {
    tmdbId: number
    mediaType: "collection"
    title: string
    originalTitle: string | null
    year: null             // collections have no release year
    overview: string | null
    posterPath: string | null
    backdropPath: string | null
    syncedAt: number
  }
  ```

- [ ] **Step 2: Add `getCollectionDetails` function**

  Append after `getTvDetails` (after line 289):
  ```ts
  export async function getCollectionDetails(
    tmdbId: number,
    apiKey: string
  ): Promise<TmdbCollectionDetails & { parts: TmdbCollectionPart[] }> {
    const data = await tmdbFetch(`/3/collection/${tmdbId}`, {}, apiKey, TTL_LONG)
    const c = data as Record<string, unknown>
    const rawParts = (c.parts as Record<string, unknown>[]) ?? []
    const parts: TmdbCollectionPart[] = rawParts.map((p) => {
      const releaseDate = p.release_date as string | null
      const yearNum = releaseDate ? parseInt(releaseDate.slice(0, 4), 10) : null
      return {
        tmdbId: p.id as number,
        title: (p.name as string) ?? "",
        year: yearNum && Number.isFinite(yearNum) ? yearNum : null,
        posterPath: (p.poster_path as string | null) ?? null,
        genreIds: (p.genre_ids as number[]) ?? [],
        voteAverage: (p.vote_average as number) ?? 0,
      }
    })
    return {
      tmdbId: c.id as number,
      mediaType: "collection",
      title: (c.name as string) ?? "",
      originalTitle: (c.original_name as string | null) ?? null,
      year: null,
      overview: (c.overview as string | null) ?? null,
      posterPath: (c.poster_path as string | null) ?? null,
      backdropPath: (c.backdrop_path as string | null) ?? null,
      syncedAt: Date.now(),
      parts,
    }
  }
  ```

- [ ] **Step 3: Add `searchCollections` function**

  Append after `getCollectionDetails`:
  ```ts
  export async function searchCollections(
    query: string,
    apiKey: string
  ): Promise<Array<{ tmdbId: number; title: string; posterPath: string | null }>> {
    const data = await tmdbFetch("/3/search/collection", { query }, apiKey, TTL_SHORT)
    const results = (data as { results: Record<string, unknown>[] }).results ?? []
    return results.map((r) => ({
      tmdbId: r.id as number,
      title: (r.name as string) ?? "",
      posterPath: (r.poster_path as string | null) ?? null,
    }))
  }
  ```

- [ ] **Step 4: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: zero errors.

- [ ] **Step 5: Commit**

  ```bash
  git add lib/tmdb.ts
  git commit -m "feat: add TmdbCollectionDetails, getCollectionDetails, searchCollections"
  ```

---

## Chunk 3: Plex API — DRY Fix + fetchPlexCollections

### Task 3: Extract `parseTmdbGuid` and add `fetchPlexCollections` to `lib/plex.ts`

**Skills:** `none`

**Files:**
- Modify: `lib/plex.ts`

Currently `fetchPlexTmdbMap` has inline GUID extraction that the new `fetchPlexCollections` would duplicate. Extract it as a private helper first.

- [ ] **Step 1: Add `title?: string` to the `PlexMetadata` type (line 8–12)**

  Change:
  ```ts
  type PlexMetadata = {
    addedAt?: number
    Guid?: PlexGuid[]
    Media?: Array<{ Part?: Array<{ file?: string }> }>
  }
  ```
  To:
  ```ts
  type PlexMetadata = {
    addedAt?: number
    title?: string
    Guid?: PlexGuid[]
    Media?: Array<{ Part?: Array<{ file?: string }> }>
  }
  ```

- [ ] **Step 2: Add `parseTmdbGuid` private helper after the `PAGE_SIZE` constant (line 21)**

  Add after `const PAGE_SIZE = 200`:
  ```ts
  /** Extracts the TMDB numeric ID from a Plex Guid array. Returns null if absent or unparseable. */
  function parseTmdbGuid(guids: string[]): number | null {
    const guid = guids.find((g) => g.startsWith("tmdb://"))
    if (!guid) return null
    const id = parseInt(guid.slice("tmdb://".length), 10)
    return Number.isFinite(id) ? id : null
  }
  ```

- [ ] **Step 3: Update `fetchPlexTmdbMap` to use `parseTmdbGuid` (lines 156–160)**

  Change:
  ```ts
  for (const { dirName, guids } of items) {
    const tmdbGuid = guids.find((g) => g.startsWith("tmdb://"))
    if (!tmdbGuid) continue
    const tmdbId = parseInt(tmdbGuid.slice("tmdb://".length), 10)
    if (Number.isFinite(tmdbId)) map[dirName] = tmdbId
  }
  ```
  To:
  ```ts
  for (const { dirName, guids } of items) {
    const tmdbId = parseTmdbGuid(guids)
    if (tmdbId !== null) map[dirName] = tmdbId
  }
  ```

- [ ] **Step 4: Add `fetchPlexCollections` after `fetchPlexTmdbMap`**

  Append at end of `lib/plex.ts`:
  ```ts
  /**
   * Fetches all collections from a Plex library section.
   * Returns title + TMDB collection ID for each collection that has a tmdb:// GUID.
   * Collections without a TMDB GUID have tmdbId: null.
   *
   * Note: The exact Plex response shape for /collections should be verified
   * against a live Plex instance — the Guid array format is assumed to mirror
   * item GUIDs (e.g. [{ id: "tmdb://131295" }]).
   */
  export async function fetchPlexCollections(
    baseUrl: string,
    token: string,
    libraryKey: string
  ): Promise<Array<{ title: string; tmdbId: number | null }>> {
    const results: Array<{ title: string; tmdbId: number | null }> = []
    let offset = 0

    while (true) {
      const url = new URL(`${baseUrl}/library/sections/${libraryKey}/collections`)
      url.searchParams.set("X-Plex-Container-Start", String(offset))
      url.searchParams.set("X-Plex-Container-Size", String(PAGE_SIZE))
      url.searchParams.set("includeGuids", "1")

      const res = await fetch(url.toString(), {
        headers: { "X-Plex-Token": token, Accept: "application/json" },
        signal: AbortSignal.timeout(30000),
      })

      if (!res.ok) {
        throw new Error(`Plex returned HTTP ${res.status} for collections in section ${libraryKey}`)
      }

      const data = (await res.json()) as PlexAllResponse
      const metadata = data.MediaContainer.Metadata ?? []

      for (const item of metadata) {
        const guids = (item.Guid ?? []).map((g) => g.id)
        results.push({
          title: item.title ?? "",
          tmdbId: parseTmdbGuid(guids),
        })
      }

      if (metadata.length < PAGE_SIZE) break
      offset += metadata.length
    }

    return results
  }
  ```

- [ ] **Step 5: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: zero errors.

- [ ] **Step 6: Commit**

  ```bash
  git add lib/plex.ts
  git commit -m "refactor: extract parseTmdbGuid helper; add fetchPlexCollections"
  ```

---

## Chunk 4: Extend `upsertMediaAndMatch` + Fix Match Route DRY + Validators

### Task 4: Extend `upsertMediaAndMatch` in `lib/sync.ts`

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/sync.ts:9-50`

- [ ] **Step 1: Load skills** — Read the `drizzle-orm` skill in full before proceeding.

- [ ] **Step 2: Add `TmdbCollectionDetails` to the import from `@/lib/tmdb`**

  Change line 9–18:
  ```ts
  import {
    findByImdbId,
    searchMovies,
    searchTv,
    getMovieDetails,
    getTvDetails,
    TmdbConfigError,
    type TmdbMovieDetails,
    type TmdbTvDetails,
    type TmdbCollectionDetails,
  } from "@/lib/tmdb"
  ```

- [ ] **Step 3: Update `upsertMediaAndMatch` signature and body**

  Replace lines 27–50:
  ```ts
  export function upsertMediaAndMatch(
    folderId: string,
    title: string,
    details: TmdbMovieDetails | TmdbTvDetails | TmdbCollectionDetails,
    matchSource: "plex" | "tmdb-id" | "imdb-id" | "search" | "manual",
    collectionTmdbId?: number | null
  ): void {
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
        .values({
          folderId,
          title,
          tmdbId: details.tmdbId,
          mediaType: details.mediaType,
          matchSource,
          matchedAt: now,
          collectionTmdbId: collectionTmdbId ?? null,
        })
        .onConflictDoUpdate({
          target: [posterMatches.folderId, posterMatches.title],
          set: {
            tmdbId: details.tmdbId,
            mediaType: details.mediaType,
            matchSource,
            matchedAt: now,
            collectionTmdbId: collectionTmdbId ?? null,
          },
        })
        .run()
    })
  }
  ```

- [ ] **Step 4: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: zero errors. Existing callers are unaffected — `collectionTmdbId` is optional and defaults to `null`.

### Task 5: Update validators + fix match route DRY

**Skills:** `drizzle-orm`, `nextjs-app-router-fundamentals`

**Files:**
- Modify: `lib/validators.ts:3,31-37`
- Modify: `app/api/asset-folders/[id]/matches/route.ts`

- [ ] **Step 5: Add `matchMediaTypeSchema` to `lib/validators.ts`**

  Add after line 3 (`export const assetFolderTypeSchema = ...`):
  ```ts
  // Extends assetFolderTypeSchema with "collection" for manual poster matching.
  // assetFolderTypeSchema remains "movie" | "tv" — folder types are unchanged.
  export const matchMediaTypeSchema = z.enum(["movie", "tv", "collection"])
  ```

  Update `matchPosterSchema` (lines 31–35) to use it:
  ```ts
  export const matchPosterSchema = z.object({
    title: z.string().min(1, "Title is required"),
    tmdbId: z.number().int().positive("tmdbId must be a positive integer"),
    mediaType: matchMediaTypeSchema,
  })
  ```

  Update `MatchPosterInput` (line 37):
  ```ts
  export type MatchPosterInput = z.infer<typeof matchPosterSchema>
  ```

- [ ] **Step 6: Update `app/api/asset-folders/[id]/matches/route.ts`**

  Replace the full file content with the following (key changes: import `upsertMediaAndMatch` + `TmdbCollectionDetails` + `getCollectionDetails`; update `MatchResponse.mediaType`; fix media type guard; replace inline transaction with `upsertMediaAndMatch`):

  ```ts
  export const dynamic = "force-dynamic"
  import { NextResponse } from "next/server"
  import { and, eq } from "drizzle-orm"
  import { db, getAssetFolderById, getSettings } from "@/lib/db"
  import { mediaItems, posterMatches } from "@/lib/schema"
  import { matchPosterSchema } from "@/lib/validators"
  import {
    getMovieDetails,
    getTvDetails,
    getCollectionDetails,
    TmdbConfigError,
    TmdbUpstreamError,
  } from "@/lib/tmdb"
  import { upsertMediaAndMatch } from "@/lib/sync"
  import { logger } from "@/lib/logger"

  type MatchResponse = {
    tmdbId: number
    mediaType: "movie" | "tv" | "collection"
    title: string
    year: number | null
    genres: { id: number; name: string }[]
    certification: string | null
    voteAverage: number
    posterPath: string | null
  }

  // GET /api/asset-folders/[id]/matches
  export async function GET(
    _request: Request,
    { params }: { params: Promise<{ id: string }> }
  ) {
    try {
      const { id } = await params
      const folder = getAssetFolderById(id)
      if (!folder) return NextResponse.json({ error: "Not found" }, { status: 404 })

      const rows = db
        .select({
          dirTitle: posterMatches.title,
          tmdbId: mediaItems.tmdbId,
          mediaType: mediaItems.mediaType,
          mediaTitle: mediaItems.title,
          year: mediaItems.year,
          genres: mediaItems.genres,
          certification: mediaItems.certification,
          voteAverage: mediaItems.voteAverage,
          posterPath: mediaItems.posterPath,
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

      const record: Record<string, MatchResponse> = {}
      for (const row of rows) {
        record[row.dirTitle] = {
          tmdbId: row.tmdbId,
          mediaType: row.mediaType as "movie" | "tv" | "collection",
          title: row.mediaTitle,
          year: row.year,
          genres: row.genres ? (JSON.parse(row.genres) as { id: number; name: string }[]) : [],
          certification: row.certification,
          voteAverage: row.voteAverage ?? 0,
          posterPath: row.posterPath,
        }
      }

      return NextResponse.json(record)
    } catch (err) {
      logger.error({ msg: "matches_get_failed", err: err instanceof Error ? err.message : String(err) })
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
  }

  // POST /api/asset-folders/[id]/matches
  export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
  ) {
    try {
      const { id } = await params
      const folder = getAssetFolderById(id)
      if (!folder) return NextResponse.json({ error: "Not found" }, { status: 404 })

      const body: unknown = await request.json()
      const parsed = matchPosterSchema.safeParse(body)
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
      }

      const { title, tmdbId, mediaType } = parsed.data

      // Collections live inside movie folders — allow mediaType "collection" when folder.type is "movie"
      const validForFolder =
        mediaType === folder.type ||
        (mediaType === "collection" && folder.type === "movie")
      if (!validForFolder) {
        return NextResponse.json(
          { error: `Media type mismatch: folder is ${folder.type}` },
          { status: 400 }
        )
      }

      const settings = getSettings()
      const apiKey = settings?.tmdbApiKey ?? ""

      let responsePayload: MatchResponse

      if (mediaType === "collection") {
        const { parts: _, ...collectionDetails } = await getCollectionDetails(tmdbId, apiKey)
        upsertMediaAndMatch(id, title, collectionDetails, "manual", null)
        responsePayload = {
          tmdbId: collectionDetails.tmdbId,
          mediaType: "collection",
          title: collectionDetails.title,
          year: null,
          genres: [],
          certification: null,
          voteAverage: 0,
          posterPath: collectionDetails.posterPath,
        }
      } else {
        const details =
          mediaType === "movie"
            ? await getMovieDetails(tmdbId, apiKey)
            : await getTvDetails(tmdbId, apiKey)
        upsertMediaAndMatch(id, title, details, "manual", null)
        responsePayload = {
          tmdbId: details.tmdbId,
          mediaType: details.mediaType,
          title: details.title,
          year: details.year,
          genres: JSON.parse(details.genres) as { id: number; name: string }[],
          certification: details.certification,
          voteAverage: details.voteAverage,
          posterPath: details.posterPath,
        }
      }

      logger.info({ msg: "poster_matched", folderId: id, title, tmdbId, mediaType })
      return NextResponse.json(responsePayload)
    } catch (err) {
      if (err instanceof TmdbConfigError) {
        return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
      }
      if (err instanceof TmdbUpstreamError) {
        if (err.notFound) {
          return NextResponse.json({ error: "TMDB ID not found" }, { status: 400 })
        }
        return NextResponse.json({ error: "TMDB request failed" }, { status: 502 })
      }
      logger.error({ msg: "matches_post_failed", err: err instanceof Error ? err.message : String(err) })
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
  }

  // DELETE /api/asset-folders/[id]/matches?title=<url-encoded>
  export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
  ) {
    try {
      const { id } = await params
      const { searchParams } = new URL(request.url)
      const title = searchParams.get("title")

      if (!title) {
        return NextResponse.json({ error: "title query param is required" }, { status: 400 })
      }

      const [deleted] = db
        .delete(posterMatches)
        .where(and(eq(posterMatches.folderId, id), eq(posterMatches.title, title)))
        .returning()
        .all()

      if (!deleted) {
        return NextResponse.json({ error: "Match not found" }, { status: 404 })
      }

      logger.info({ msg: "poster_unmatched", folderId: id, title })
      return new Response(null, { status: 204 })
    } catch (err) {
      logger.error({ msg: "matches_delete_failed", err: err instanceof Error ? err.message : String(err) })
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
  }
  ```

  > **DRY fix:** The old inline `db.transaction()` in the POST handler (lines 113–130) is replaced by a call to `upsertMediaAndMatch`. This eliminates the duplication with `lib/sync.ts`.
  > `mediaItems` and `posterMatches` are no longer imported directly — they were only needed for the inline transaction.

- [ ] **Step 7: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: zero errors.

- [ ] **Step 8: Commit**

  ```bash
  git add lib/sync.ts lib/validators.ts app/api/asset-folders/[id]/matches/route.ts
  git commit -m "feat: extend upsertMediaAndMatch for collections; fix match route DRY; add matchMediaTypeSchema"
  ```

---

## Chunk 5: Collection Sync Task + Registration

### Task 6: Create `lib/plex-collection-sync.ts`

**Skills:** `drizzle-orm`, `application-logging`

**Files:**
- Create: `lib/plex-collection-sync.ts`

- [ ] **Step 1: Load skills** — Read the `drizzle-orm` and `application-logging` skills in full before proceeding.

- [ ] **Step 2: Create `lib/plex-collection-sync.ts`**

  ```ts
  // lib/plex-collection-sync.ts — server-only
  import { mkdir } from "fs/promises"
  import { join } from "path"
  import { eq, and } from "drizzle-orm"
  import { db, getSettings } from "@/lib/db"
  import { assetFolders, posterMatches, parsePlexKeys } from "@/lib/schema"
  import { fetchPlexCollections } from "@/lib/plex"
  import { getCollectionDetails, type TmdbCollectionPart } from "@/lib/tmdb"
  import { upsertMediaAndMatch } from "@/lib/sync"
  import { logger } from "@/lib/logger"

  export async function plexCollectionSync(
    signal: AbortSignal,
    onProgress: (current: number, total: number) => void
  ): Promise<void> {
    const settings = getSettings()
    if (!settings?.plexUrl || !settings.plexToken) {
      logger.info({ msg: "plex_collection_sync_skipped", reason: "plex_not_configured" })
      return
    }
    const apiKey = settings.tmdbApiKey ?? ""
    if (!apiKey) {
      logger.info({ msg: "plex_collection_sync_skipped", reason: "tmdb_not_configured" })
      return
    }

    const plexUrl = settings.plexUrl.replace(/\/+$/, "")
    const { plexToken } = settings

    const folders = db
      .select()
      .from(assetFolders)
      .all()
      .filter((f) => f.plexLibraryKeys)

    // Pass 1: collect all pending collections to establish a fixed total
    type PendingItem = { folder: typeof folders[number]; title: string; tmdbId: number }
    const pending: PendingItem[] = []

    for (const folder of folders) {
      if (signal.aborted) break
      const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
      if (libraryKeys.length === 0) continue

      for (const key of libraryKeys) {
        if (signal.aborted) break
        logger.debug({ msg: "plex_collection_fetching", folderId: folder.id, libraryKey: key })
        try {
          const collections = await fetchPlexCollections(plexUrl, plexToken, key)
          const withTmdb = collections.filter(
            (c): c is { title: string; tmdbId: number } => c.tmdbId !== null
          )
          if (withTmdb.length > 0) {
            logger.info({
              msg: "plex_collection_section_fetched",
              folderId: folder.id,
              libraryKey: key,
              count: withTmdb.length,
            })
          } else {
            logger.debug({
              msg: "plex_collection_section_fetched",
              folderId: folder.id,
              libraryKey: key,
              count: 0,
            })
          }
          for (const c of withTmdb) pending.push({ folder, ...c })
        } catch (err) {
          logger.warn({
            msg: "plex_collection_fetch_failed",
            folderId: folder.id,
            libraryKey: key,
            err: err instanceof Error ? err.message : String(err),
          })
        }
      }
    }

    const total = pending.length
    let processed = 0
    let matched = 0
    let skipped = 0
    let errors = 0

    onProgress(0, total)

    // Pass 2: process each collection against the fixed total
    for (const { folder, title, tmdbId } of pending) {
      if (signal.aborted) break
      try {
        // Skip manually matched collection directories
        const existing = db
          .select({ matchSource: posterMatches.matchSource })
          .from(posterMatches)
          .where(and(eq(posterMatches.folderId, folder.id), eq(posterMatches.title, title)))
          .get()

        if (existing?.matchSource === "manual") {
          logger.debug({ msg: "plex_collection_skip_manual", folderId: folder.id, title })
          skipped++
          processed++
          onProgress(processed, total)
          continue
        }

        // Create directory — no-op if already exists
        const dirPath = join(folder.path, title)
        try {
          await mkdir(dirPath, { recursive: false })
          logger.info({ msg: "plex_collection_dir_created", folderId: folder.id, title, path: dirPath })
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err
        }

        // Fetch collection details and upsert
        const { parts, ...collectionDetails } = await getCollectionDetails(tmdbId, apiKey)
        upsertMediaAndMatch(folder.id, title, collectionDetails, "plex")
        logger.info({ msg: "plex_collection_matched", folderId: folder.id, title, tmdbId })

        // Link or upsert member movies
        processCollectionParts(folder.id, parts, tmdbId)

        matched++
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err)
        logger.error({ msg: "plex_collection_item_failed", folderId: folder.id, title, reason })
        errors++
      }

      processed++
      onProgress(processed, total)
    }

    logger.info({ msg: "plex_collection_sync_done", processed, matched, skipped, errors })
  }

  /**
   * For each part of a collection:
   * - If the corresponding directory is unmatched: upsert as a movie match linked to the collection.
   * - If already matched (non-manual): update collectionTmdbId only.
   * - If manually matched: leave untouched.
   *
   * Parts with no year are skipped — cannot derive directory name without release year.
   * Genre IDs are stored as a raw JSON number array (not resolved to {id,name} objects).
   */
  function processCollectionParts(
    folderId: string,
    parts: TmdbCollectionPart[],
    collectionTmdbId: number
  ): void {
    for (const part of parts) {
      if (part.year === null) continue
      const partDirName = `${part.title} (${part.year})`

      const existingPart = db
        .select({ matchSource: posterMatches.matchSource })
        .from(posterMatches)
        .where(and(eq(posterMatches.folderId, folderId), eq(posterMatches.title, partDirName)))
        .get()

      if (existingPart === undefined) {
        // Unmatched — upsert as a movie match with collection link
        upsertMediaAndMatch(
          folderId,
          partDirName,
          {
            tmdbId: part.tmdbId,
            mediaType: "movie",
            title: part.title,
            originalTitle: "",
            year: part.year,
            overview: "",
            tagline: null,
            genres: JSON.stringify(part.genreIds), // raw genre ID array; resolved via future genre cache
            runtime: null,
            voteAverage: part.voteAverage,
            imdbId: null,
            certification: null,
            posterPath: part.posterPath,
            backdropPath: null,
            status: null,
            originalLanguage: "",
            popularity: 0,
            syncedAt: Date.now(),
          },
          "plex",
          collectionTmdbId
        )
        logger.debug({ msg: "plex_collection_part_upserted", folderId, title: partDirName, collectionTmdbId })
      } else if (existingPart.matchSource !== "manual") {
        // Already matched — update collection link only
        db.update(posterMatches)
          .set({ collectionTmdbId })
          .where(and(eq(posterMatches.folderId, folderId), eq(posterMatches.title, partDirName)))
          .run()
        logger.debug({ msg: "plex_collection_part_linked", folderId, title: partDirName, collectionTmdbId })
      }
      // manual matches: leave fully untouched
    }
  }
  ```

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: zero errors.

### Task 7: Register the scheduled task

**Skills:** `cron-scheduling`

**Files:**
- Modify: `lib/scheduler.ts:8,20`
- Modify: `lib/db.ts:29-32`
- Modify: `app/schedule/page.tsx` (SYNC_DESCRIPTIONS object)

- [ ] **Step 4: Load skills** — Read the `cron-scheduling` skill in full before proceeding.

- [ ] **Step 5: Add import + handler to `lib/scheduler.ts`**

  Add import at line 8 (after the `plexRecentlyAddedSync` import):
  ```ts
  import { plexCollectionSync } from "@/lib/plex-collection-sync"
  ```

  Add to the `TASK_HANDLERS` map after line 20:
  ```ts
  "plex-collection-sync": (sig, onP) => plexCollectionSync(sig, onP),
  ```

- [ ] **Step 6: Add seed row to `lib/db.ts`**

  Add `"plex-collection-sync"` to the `.values([...])` array (after the `"plex-recently-added"` row, line 29):
  ```ts
  { id: "plex-collection-sync", label: "Plex Collection Sync", enabled: 0, cronExpr: "0 */6 * * *" },
  ```

  Add the label-sync update after line 38:
  ```ts
  db.update(scheduledTasks).set({ label: "Plex Collection Sync" }).where(eq(scheduledTasks.id, "plex-collection-sync")).run()
  ```

- [ ] **Step 7: Wire the task into `app/schedule/page.tsx`**

  The schedule page hardcodes each card — adding to `SYNC_DESCRIPTIONS` alone is not enough. Make three targeted changes:

  **6a. Add to `SYNC_DESCRIPTIONS` (around line 310):**
  ```ts
  "plex-collection-sync": "Syncs all Plex collections. Matches collection folders and links member movies via TMDB.",
  ```

  **6b. Extend `PlexCard` to accept and render both Plex tasks (replace `PlexCard`, lines 359–385):**

  Both plex tasks share a card under the "Plex" header. Add a `Library` icon import alongside existing lucide imports, then replace the component:
  ```tsx
  function PlexCard({
    watcherTask,
    collectionTask,
    isCancelling,
    cancelVariables,
    onRun,
    onCancel,
    onPatch,
  }: {
    watcherTask: ScheduledTaskResponse
    collectionTask: ScheduledTaskResponse
    isCancelling: boolean
    cancelVariables: string | undefined
    onRun: (id: string) => void
    onCancel: (id: string) => void
    onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string }) => void
  }) {
    return (
      <TaskCard icon={Tv} title="Plex">
        <TaskSection
          task={watcherTask}
          icon={Rss}
          description={SYNC_DESCRIPTIONS["plex-recently-added"]!}
          isCancelling={isCancelling && cancelVariables === watcherTask.id}
          onRun={onRun}
          onCancel={onCancel}
          onPatch={onPatch}
        />
        <TaskSection
          task={collectionTask}
          icon={Library}
          description={SYNC_DESCRIPTIONS["plex-collection-sync"]!}
          isCancelling={isCancelling && cancelVariables === collectionTask.id}
          onRun={onRun}
          onCancel={onCancel}
          onPatch={onPatch}
        />
      </TaskCard>
    )
  }
  ```

  > `Library` is the lucide-react icon. Add it to the existing lucide import line at the top of the file.

  **6c. Extract the new task and update the `PlexCard` render call (lines 540–581):**

  Add task extraction after line 543:
  ```ts
  const plexCollectionTask = tasks.find((t) => t.id === "plex-collection-sync")
  ```

  Replace the `plexWatcherTask &&` conditional render:
  ```tsx
  // Before
  {plexWatcherTask && (
    <PlexCard
      task={plexWatcherTask}
      isCancelling={cancelMutation.isPending && cancelMutation.variables === plexWatcherTask.id}
      onRun={(id) => runNowMutation.mutate(id)}
      onCancel={(id) => cancelMutation.mutate(id)}
      onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
    />
  )}

  // After
  {plexWatcherTask && plexCollectionTask && (
    <PlexCard
      watcherTask={plexWatcherTask}
      collectionTask={plexCollectionTask}
      isCancelling={cancelMutation.isPending}
      cancelVariables={cancelMutation.variables}
      onRun={(id) => runNowMutation.mutate(id)}
      onCancel={(id) => cancelMutation.mutate(id)}
      onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
    />
  )}
  ```

- [ ] **Step 9: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: zero errors.

- [ ] **Step 10: Commit**

  ```bash
  git add lib/plex-collection-sync.ts lib/scheduler.ts lib/db.ts app/schedule/page.tsx
  git commit -m "feat: add plex-collection-sync scheduled task"
  ```

---

## Chunk 6: TMDB Search API + Match Dialog

### Task 8: Update TMDB search route

**Skills:** `nextjs-app-router-fundamentals`

**Files:**
- Modify: `app/api/tmdb/search/route.ts`

- [ ] **Step 1: Load skills** — Read the `nextjs-app-router-fundamentals` skill in full before proceeding.

- [ ] **Step 2: Update `app/api/tmdb/search/route.ts` to handle `type=collection`**

  Replace the full file:
  ```ts
  export const dynamic = "force-dynamic"
  import { NextResponse } from "next/server"
  import { getSettings } from "@/lib/db"
  import { searchMovies, searchTv, searchCollections, TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"

  export async function GET(request: Request) {
    try {
      const { searchParams } = new URL(request.url)
      const q = searchParams.get("q")
      const type = searchParams.get("type")
      const yearRaw = searchParams.get("year")

      if (!q || !type) {
        return NextResponse.json({ error: "q and type are required" }, { status: 400 })
      }
      if (type !== "movie" && type !== "tv" && type !== "collection") {
        return NextResponse.json({ error: "type must be movie, tv, or collection" }, { status: 400 })
      }

      const year = yearRaw ? Number(yearRaw) : undefined
      const settings = getSettings()
      const apiKey = settings?.tmdbApiKey ?? ""

      const results =
        type === "movie"
          ? await searchMovies(q, year, apiKey)
          : type === "tv"
            ? await searchTv(q, year, apiKey)
            : await searchCollections(q, apiKey)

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

  > Collection search results have shape `{ tmdbId, title, posterPath }` — no `year` or `voteAverage`. The dialog handles this by hiding the year/vote row for collection results.

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: zero errors.

### Task 9: Update `components/match-dialog.tsx` + `MatchEntry` type

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Modify: `components/match-dialog.tsx`
- Verify: `MatchEntry` type used in `components/poster-grid.tsx` — add `"collection"` to `mediaType`

- [ ] **Step 4: Load skills** — Read the `shadcn` and `tanstack-query` skills in full before proceeding.

- [ ] **Step 5: Update `MatchEntry` in `components/poster-grid.tsx`**

  Find the `MatchEntry` type (around line 48):
  ```ts
  // Before
  type MatchEntry = {
    tmdbId: number
    mediaType: "movie" | "tv"
    ...
  }
  // After
  type MatchEntry = {
    tmdbId: number
    mediaType: "movie" | "tv" | "collection"
    ...
  }
  ```

- [ ] **Step 6: Update types in `components/match-dialog.tsx`**

  Update `TmdbResult` (lines 18–25):
  ```ts
  type TmdbResult = {
    tmdbId: number
    mediaType: "movie" | "tv" | "collection"
    title: string
    year: number | null
    posterPath: string | null
    voteAverage: number
  }
  ```

  Update `TmdbPreviewDetails` (lines 37–45):
  ```ts
  type TmdbPreviewDetails = {
    tmdbId: number
    mediaType: "movie" | "tv" | "collection"
    title: string
    year: number | null
    certification: string | null
    posterPath: string | null
    voteAverage: number
  }
  ```

  Update `MatchResult` (lines 27–35):
  ```ts
  type MatchResult = {
    tmdbId: number
    mediaType: "movie" | "tv" | "collection"
    title: string
    year: number | null
    certification: string | null
    voteAverage: number
    posterPath: string | null
  }
  ```

  Update `matchMutation` param type (line 252):
  ```ts
  // Before
  mutationFn: (result: { tmdbId: number; mediaType: "movie" | "tv" }) =>
  // After
  mutationFn: (result: { tmdbId: number; mediaType: "movie" | "tv" | "collection" }) =>
  ```

- [ ] **Step 7: Add collection search mode to the search logic**

  Find where `fetchSearch` is called in the search query (the `useQuery` that calls `fetchSearch`). It currently passes `folderType` as the `type` argument. Change it to use an effective search type:

  Before the relevant `useQuery`, add:
  ```ts
  // Use "collection" search when the current match is a collection
  const effectiveSearchType = currentMatch?.mediaType === "collection" ? "collection" : folderType
  ```

  Then update the `fetchSearch` call from `fetchSearch(debouncedQuery, folderType, ...)` to `fetchSearch(debouncedQuery, effectiveSearchType, ...)`.

  > `effectiveSearchType` replaces `folderType` only in the search query. All other uses of `folderType` (e.g., passed to auto-confirm paths) remain unchanged.

- [ ] **Step 8: Update `ResultRow` to hide year/vote for collection results**

  Replace the second `<p>` in `ResultRow` (lines 143–145):
  ```tsx
  // Before
  <p className="text-xs text-muted-foreground">
    {result.year ?? "Unknown year"} · ★ {result.voteAverage.toFixed(1)}
  </p>

  // After
  {result.mediaType !== "collection" && (
    <p className="text-xs text-muted-foreground">
      {result.year ?? "Unknown year"} · ★ {result.voteAverage.toFixed(1)}
    </p>
  )}
  ```

- [ ] **Step 9: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: zero errors.

- [ ] **Step 10: Commit**

  ```bash
  git add app/api/tmdb/search/route.ts components/match-dialog.tsx components/poster-grid.tsx
  git commit -m "feat: collection search in TMDB route and match dialog"
  ```
