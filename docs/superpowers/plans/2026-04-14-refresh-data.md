# Refresh Data Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: ✅ Implemented**

**Goal:** Add a "Refresh Data" action to the poster card `...` menu that re-scans disk, regenerates the cached thumbnail, upserts season poster state in a new DB table, and (for matched cards) re-fetches TMDB metadata — all without a page reload.

**Architecture:** A shared `lib/media-refresh.ts` module owns the refresh logic. A new `POST /api/asset-folders/[id]/posters/[title]/refresh` route exposes it. `PosterCard` gains an `onRefreshData` prop and menu item. `PosterGrid` drives the mutation and calls the existing `refreshCard` (from Per-Card Loading State) on success.

**Tech Stack:** Next.js 16 App Router, Drizzle ORM (better-sqlite3), TanStack Query v5 `useMutation`, shadcn/ui `DropdownMenuItem`, lucide-react

---

## File Map

| File | Action |
|------|--------|
| `lib/thumbnails.ts` | Add `thumbCachePath` helper |
| `lib/sync.ts` | Export `upsertMediaItem` for standalone use |
| `app/api/asset-folders/[id]/thumb/[title]/route.ts` | Use `thumbCachePath` |
| `app/api/asset-folders/[id]/posters/[title]/route.ts` | Use `thumbCachePath` |
| `lib/schema.ts` | Add `seasonPosterStates` table + `SeasonPosterState` type |
| `drizzle/migrations/0002_season_poster_states.sql` | New migration SQL |
| `drizzle/migrations/meta/_journal.json` | Add new migration entry |
| `lib/media-refresh.ts` | New — `refreshCardData` function |
| `lib/__tests__/media-refresh.test.ts` | New — 7 unit tests |
| `app/api/asset-folders/[id]/posters/[title]/refresh/route.ts` | New POST route |
| `components/poster-card.tsx` | Add `onRefreshData` prop + menu item |
| `components/poster-grid.tsx` | Add `refreshMutation`, wire `onRefreshData` prop |

---

## Task 1: DB Schema + Migration

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/schema.ts`
- Create: `drizzle/migrations/0002_season_poster_states.sql`
- Modify: `drizzle/migrations/meta/_journal.json`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:drizzle-orm`

- [ ] **Step 2: Add `seasonPosterStates` table to `lib/schema.ts`**

  Append after the last table definition in `lib/schema.ts`. All needed imports (`text`, `integer`, `primaryKey`, `sqliteTable`) are already at line 2.

  ```ts
  export const seasonPosterStates = sqliteTable(
    "season_poster_states",
    {
      folderId:     text("folder_id").notNull(),
      dirTitle:     text("dir_title").notNull(),
      seasonNumber: integer("season_number").notNull(),
      hasPoster:    integer("has_poster", { mode: "boolean" }).notNull(),
    },
    (t) => [primaryKey({ columns: [t.folderId, t.dirTitle, t.seasonNumber] })]
  )

  export type SeasonPosterState = typeof seasonPosterStates.$inferSelect
  ```

- [ ] **Step 3: Create `drizzle/migrations/0002_season_poster_states.sql`**

  ```sql
  CREATE TABLE IF NOT EXISTS "season_poster_states" (
    "folder_id"     TEXT NOT NULL,
    "dir_title"     TEXT NOT NULL,
    "season_number" INTEGER NOT NULL,
    "has_poster"    INTEGER NOT NULL,
    PRIMARY KEY ("folder_id", "dir_title", "season_number")
  );
  ```

- [ ] **Step 4: Register migration in `drizzle/migrations/meta/_journal.json`**

  Add the new entry to the `"entries"` array:

  ```json
  {
    "idx": 2,
    "version": "6",
    "when": 1776110400000,
    "tag": "0002_season_poster_states",
    "breakpoints": true
  }
  ```

  The file should look like:

  ```json
  {
    "version": "7",
    "dialect": "sqlite",
    "entries": [
      {
        "idx": 0,
        "version": "6",
        "when": 1742256000000,
        "tag": "0000_init",
        "breakpoints": true
      },
      {
        "idx": 1,
        "version": "6",
        "when": 1744574400000,
        "tag": "0001_add_run_after_library_sync",
        "breakpoints": true
      },
      {
        "idx": 2,
        "version": "6",
        "when": 1776110400000,
        "tag": "0002_season_poster_states",
        "breakpoints": true
      }
    ]
  }
  ```

- [ ] **Step 5: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 6: Commit**

  ```bash
  git add lib/schema.ts drizzle/migrations/0002_season_poster_states.sql drizzle/migrations/meta/_journal.json
  git commit -m "feat: add season_poster_states schema and migration"
  ```

---
## Task 2: Extract Shared Utilities

**Skills:** none

**Files:**
- Modify: `lib/thumbnails.ts`
- Modify: `lib/sync.ts`
- Modify: `app/api/asset-folders/[id]/thumb/[title]/route.ts`
- Modify: `app/api/asset-folders/[id]/posters/[title]/route.ts`

The thumb cache path hash (`createHash("sha256")...hex().slice(0,16)`) already appears in both existing route handlers. `lib/media-refresh.ts` would add a third copy without this extraction. `lib/sync.ts` already owns `upsertMediaAndMatch`; exporting a standalone `upsertMediaItem` avoids duplicating the `mediaItems` upsert in `media-refresh.ts`.

- [ ] **Step 1: Add `thumbCachePath` to `lib/thumbnails.ts`**

  Read `lib/thumbnails.ts` first. It already imports `join` from `"path"` and `THUMBS_DIR` from `"@/lib/constants"`. Add `createHash` to imports:

  ```ts
  import { createHash } from "crypto"
  ```

  Append after the `clearThumbnails` function:

  ```ts
  /**
   * Returns the deterministic WebP cache path for a given folder + decoded title.
   * Uses a 16-char SHA-256 prefix of the decoded title as the filename key.
   */
  export function thumbCachePath(folderId: string, decodedTitle: string): string {
    const hash = createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)
    return join(THUMBS_DIR, `${folderId}_${hash}.webp`)
  }
  ```

- [ ] **Step 2: Update `app/api/asset-folders/[id]/thumb/[title]/route.ts`**

  Read the file first. Replace:

  ```ts
  import { createHash } from "crypto"
  ```

  with:

  ```ts
  import { thumbCachePath } from "@/lib/thumbnails"
  ```

  Replace the hash + cache path computation block:

  ```ts
  // 4. Compute deterministic cache filename
  const hash = createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)
  const cacheFilename = `${id}_${hash}.webp`
  const cachePath = join(THUMBS_DIR, cacheFilename)
  ```

  with:

  ```ts
  // 4. Compute deterministic cache path
  const cachePath = thumbCachePath(id, decodedTitle)
  ```

- [ ] **Step 3: Update `app/api/asset-folders/[id]/posters/[title]/route.ts` DELETE handler**

  Read the file first. Remove `createHash` from imports (no longer needed). Also remove `join` from `"path"` imports and `THUMBS_DIR` from `"@/lib/constants"` imports — both are unused after this change.

  Add:

  ```ts
  import { thumbCachePath } from "@/lib/thumbnails"
  ```

  Replace the cache path block:

  ```ts
  const hash = createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)
  const cachePath = join(THUMBS_DIR, `${id}_${hash}.webp`)
  ```

  with:

  ```ts
  const cachePath = thumbCachePath(id, decodedTitle)
  ```

- [ ] **Step 4: Export `upsertMediaItem` from `lib/sync.ts`**

  Read `lib/sync.ts` first. `TmdbMovieDetails`, `TmdbTvDetails`, `db`, `mediaItems` are all already imported at the top. Add after the `upsertMediaAndMatch` function:

  ```ts
  /**
   * Upserts a single media item standalone (no transaction, posterMatches untouched).
   * Used by refreshCardData, which deliberately preserves the existing match row.
   */
  export function upsertMediaItem(details: TmdbMovieDetails | TmdbTvDetails): void {
    const now = Date.now()
    db.insert(mediaItems)
      .values({ ...details, syncedAt: now })
      .onConflictDoUpdate({
        target: [mediaItems.tmdbId, mediaItems.mediaType],
        set: { ...details, syncedAt: now },
      })
      .run()
  }
  ```

- [ ] **Step 5: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 6: Run full test suite to confirm no regressions**

  ```bash
  npm run test 2>&1 | tail -10
  ```

  Expected: all existing tests pass.

- [ ] **Step 7: Commit**

  ```bash
  git add lib/thumbnails.ts lib/sync.ts \
    app/api/asset-folders/[id]/thumb/[title]/route.ts \
    app/api/asset-folders/[id]/posters/[title]/route.ts
  git commit -m "refactor: extract thumbCachePath and upsertMediaItem helpers"
  ```

---
## Task 3: `lib/media-refresh.ts` (TDD)

**Skills:** `drizzle-orm`

**Files:**
- Create: `lib/__tests__/media-refresh.test.ts`
- Create: `lib/media-refresh.ts`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:drizzle-orm`

- [ ] **Step 2: Write failing tests**

  Create `lib/__tests__/media-refresh.test.ts`:

  ```ts
  // @vitest-environment node
  import { vi, describe, it, expect, beforeEach } from "vitest"

  vi.mock("fs", () => ({
    readdirSync: vi.fn(),
    existsSync: vi.fn(),
    unlinkSync: vi.fn(),
  }))

  vi.mock("@/lib/db", () => ({
    db: {
      select: vi.fn(),
      insert: vi.fn(),
      delete: vi.fn(),
      transaction: vi.fn(),
    },
    getAssetFolderById: vi.fn(),
    getSettings: vi.fn(),
  }))

  vi.mock("@/lib/schema", () => ({
    posterMatches: {},
    mediaItems: {},
    seasonPosterStates: {},
  }))

  vi.mock("@/lib/tmdb", () => ({
    TmdbConfigError: class TmdbConfigError extends Error {
      constructor() { super("TMDB API key not configured") }
    },
    TmdbUpstreamError: class TmdbUpstreamError extends Error {
      constructor(public readonly status: number) { super(`TMDB ${status}`) }
    },
    getMovieDetails: vi.fn(),
    getTvDetails: vi.fn(),
  }))

  vi.mock("@/lib/api-utils", () => ({
    sanitizeTitlePath: vi.fn(),
  }))

  vi.mock("@/lib/thumbnails", () => ({
    thumbCachePath: vi.fn(),
  }))

  vi.mock("@/lib/sync", () => ({
    upsertMediaItem: vi.fn(),
  }))

  import { readdirSync, existsSync, unlinkSync } from "fs"
  import { db, getAssetFolderById, getSettings } from "@/lib/db"
  import { getMovieDetails, getTvDetails } from "@/lib/tmdb"
  import { sanitizeTitlePath } from "@/lib/api-utils"
  import { thumbCachePath } from "@/lib/thumbnails"
  import { upsertMediaItem } from "@/lib/sync"
  import { refreshCardData } from "@/lib/media-refresh"

  const FOLDER = { id: "f1", path: "/media/Library", type: "movie" as const }
  const SETTINGS = { tmdbApiKey: "key123" }
  const DECODED = "Breaking Bad (2008)"
  const TITLE_DIR = "/media/Library/Breaking Bad (2008)"
  const RAW_TITLE = "Breaking%20Bad%20%282008%29"

  /** Helper: make db.select().from().where().get() return value. */
  function mockSelect(returnValue: unknown) {
    const get = vi.fn().mockReturnValue(returnValue)
    const where = vi.fn().mockReturnValue({ get })
    const from = vi.fn().mockReturnValue({ where })
    vi.mocked(db.select).mockReturnValueOnce({ from } as any)
  }

  /**
   * Helper: make db.transaction() call its callback synchronously with a
   * mock tx object. Returns the list of rows passed to tx.insert().values().
   */
  function mockTransaction() {
    const insertedRows: unknown[] = []
    vi.mocked(db.transaction).mockImplementation((fn: (tx: any) => void) => {
      const txRun = vi.fn()
      const txInsert = vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((row) => {
          insertedRows.push(row)
          return { run: txRun }
        }),
      }))
      const txDelete = vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({ run: txRun }),
      })
      fn({ insert: txInsert, delete: txDelete })
    })
    return insertedRows
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getAssetFolderById).mockReturnValue(FOLDER as any)
    vi.mocked(getSettings).mockReturnValue(SETTINGS as any)
    vi.mocked(sanitizeTitlePath).mockReturnValue({
      ok: true,
      decodedTitle: DECODED,
      titleDir: TITLE_DIR,
    })
    vi.mocked(existsSync).mockReturnValue(false) // no cached thumb by default
    vi.mocked(thumbCachePath).mockReturnValue("/config/thumbs/f1_aabbccddee001122.webp")
  })

  describe("refreshCardData", () => {
    it("matched movie: mediaItems upserted, thumb deleted, posterMatches not touched", async () => {
      vi.mocked(existsSync).mockReturnValue(true) // thumb exists
      vi.mocked(readdirSync).mockReturnValue(["poster.jpg"] as any)
      const match = { tmdbId: 603, mediaType: "movie", folderId: "f1", title: DECODED }
      mockSelect(match)
      const movieDetails = { tmdbId: 603, mediaType: "movie", title: "The Matrix", genres: "[]", seasons: null }
      vi.mocked(getMovieDetails).mockResolvedValue(movieDetails as any)
      mockTransaction()

      await refreshCardData("f1", RAW_TITLE)

      // Thumb deleted using the shared helper
      expect(thumbCachePath).toHaveBeenCalledWith("f1", DECODED)
      expect(unlinkSync).toHaveBeenCalledWith("/config/thumbs/f1_aabbccddee001122.webp")
      // TMDB fetched
      expect(getMovieDetails).toHaveBeenCalledWith(603, "key123")
      expect(getTvDetails).not.toHaveBeenCalled()
      // mediaItems upserted via shared helper
      expect(upsertMediaItem).toHaveBeenCalledWith(expect.objectContaining({ tmdbId: 603 }))
      // posterMatches not modified
      expect(db.delete).not.toHaveBeenCalled()
    })

    it("matched TV with seasons: season_poster_states rows match TMDB list with correct hasPoster", async () => {
      vi.mocked(readdirSync).mockReturnValue(["poster.jpg", "Season1.jpg", "Season3.png"] as any)
      const match = { tmdbId: 1396, mediaType: "tv", folderId: "f1", title: DECODED }
      mockSelect(match)
      // TMDB says 4 seasons; disk has Season1 and Season3
      const tvDetails = {
        tmdbId: 1396, mediaType: "tv", title: "Breaking Bad", genres: "[]",
        seasons: JSON.stringify([
          { season_number: 1 }, { season_number: 2 },
          { season_number: 3 }, { season_number: 4 },
        ]),
      }
      vi.mocked(getTvDetails).mockResolvedValue(tvDetails as any)
      const insertedRows = mockTransaction()

      await refreshCardData("f1", RAW_TITLE)

      expect(upsertMediaItem).toHaveBeenCalledWith(expect.objectContaining({ tmdbId: 1396 }))
      expect(insertedRows).toHaveLength(4)
      expect(insertedRows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ seasonNumber: 1, hasPoster: true }),
          expect.objectContaining({ seasonNumber: 2, hasPoster: false }),
          expect.objectContaining({ seasonNumber: 3, hasPoster: true }),
          expect.objectContaining({ seasonNumber: 4, hasPoster: false }),
        ])
      )
    })

    it("unmatched card: no TMDB call, no mediaItems upsert, season rows only for files that exist", async () => {
      vi.mocked(readdirSync).mockReturnValue(["Season2.jpg", "Season5.png"] as any)
      mockSelect(undefined) // no match
      const insertedRows = mockTransaction()

      await refreshCardData("f1", RAW_TITLE)

      expect(getMovieDetails).not.toHaveBeenCalled()
      expect(getTvDetails).not.toHaveBeenCalled()
      expect(upsertMediaItem).not.toHaveBeenCalled()
      expect(insertedRows).toHaveLength(2)
      expect(insertedRows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ seasonNumber: 2, hasPoster: true }),
          expect.objectContaining({ seasonNumber: 5, hasPoster: true }),
        ])
      )
    })

    it("missing poster file: completes without error, no season rows", async () => {
      vi.mocked(readdirSync).mockReturnValue(["nfo.xml"] as any) // no poster, no season files
      mockSelect(undefined)
      const insertedRows = mockTransaction()

      await expect(refreshCardData("f1", RAW_TITLE)).resolves.toBeUndefined()
      expect(insertedRows).toHaveLength(0)
    })

    it("ENOENT (dir deleted): stale season rows purged, cached thumb deleted, resolves without error", async () => {
      vi.mocked(existsSync).mockReturnValue(true) // thumb exists
      vi.mocked(readdirSync).mockImplementation(() => {
        const err = Object.assign(new Error("ENOENT"), { code: "ENOENT" })
        throw err
      })
      mockSelect(undefined)
      const insertedRows = mockTransaction()

      await expect(refreshCardData("f1", RAW_TITLE)).resolves.toBeUndefined()
      // Thumb deleted even when dir is gone
      expect(unlinkSync).toHaveBeenCalledWith("/config/thumbs/f1_aabbccddee001122.webp")
      // Transaction ran (to purge stale rows) with zero inserts
      expect(db.transaction).toHaveBeenCalled()
      expect(insertedRows).toHaveLength(0)
    })

    it("unknown folder: throws NOT_FOUND", async () => {
      vi.mocked(getAssetFolderById).mockReturnValue(undefined)

      await expect(refreshCardData("missing", RAW_TITLE)).rejects.toThrow("NOT_FOUND")
    })

    it("path traversal: throws INVALID_PATH with correct status", async () => {
      vi.mocked(sanitizeTitlePath).mockReturnValue({ ok: false, status: 403 })

      const err = await refreshCardData("f1", "../../../etc/passwd").catch((e) => e)
      expect(err).toBeInstanceOf(Error)
      expect(err.message).toBe("INVALID_PATH")
      expect((err as Error & { status: number }).status).toBe(403)
    })
  })
  ```

- [ ] **Step 3: Run tests to verify they fail**

  ```bash
  npm run test -- lib/__tests__/media-refresh.test.ts --reporter=verbose 2>&1 | tail -20
  ```

  Expected: all 7 tests fail with "Cannot find module '@/lib/media-refresh'".

- [ ] **Step 4: Implement `lib/media-refresh.ts`**

  ```ts
  // lib/media-refresh.ts
  // Server-only module — never import in Client Components.
  import { readdirSync, existsSync, unlinkSync } from "fs"
  import { and, eq } from "drizzle-orm"
  import { db, getAssetFolderById, getSettings } from "@/lib/db"
  import { posterMatches, seasonPosterStates } from "@/lib/schema"
  import { getMovieDetails, getTvDetails, TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"
  import { upsertMediaItem } from "@/lib/sync"
  import { sanitizeTitlePath } from "@/lib/api-utils"
  import { thumbCachePath } from "@/lib/thumbnails"

  export { TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"

  const SEASON_RE = /^Season(\d+)\./i

  type SeasonEntry = { seasonNumber: number; hasPoster: boolean }

  export async function refreshCardData(folderId: string, rawTitle: string): Promise<void> {
    // 1. Load folder
    const folder = getAssetFolderById(folderId)
    if (!folder) throw new Error("NOT_FOUND")

    // 2. Sanitize path
    const result = sanitizeTitlePath(rawTitle, folder.path)
    if (!result.ok) {
      throw Object.assign(new Error("INVALID_PATH"), { status: result.status })
    }
    const { decodedTitle, titleDir } = result

    // 3. Scan dir — treat ENOENT as empty list and continue
    let fileList: string[] = []
    try {
      fileList = readdirSync(titleDir)
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err
    }

    // 4. Delete cached thumb
    const cachePath = thumbCachePath(folderId, decodedTitle)
    if (existsSync(cachePath)) unlinkSync(cachePath)

    // 5. Load match
    const match = db
      .select()
      .from(posterMatches)
      .where(and(eq(posterMatches.folderId, folderId), eq(posterMatches.title, decodedTitle)))
      .get()

    // 6. Determine season entries
    const seasonEntries: SeasonEntry[] = []

    if (match) {
      // 7. TMDB re-fetch
      const settings = getSettings()
      if (!settings?.tmdbApiKey) throw new TmdbConfigError()

      const details =
        match.mediaType === "movie"
          ? await getMovieDetails(match.tmdbId, settings.tmdbApiKey)
          : await getTvDetails(match.tmdbId, settings.tmdbApiKey)

      // Upsert mediaItems only — never touch posterMatches
      upsertMediaItem(details)

      // For matched TV: cross-reference TMDB season list against disk files
      if (match.mediaType === "tv") {
        type TmdbSeason = { season_number: number }
        const tmdbSeasons = JSON.parse((details as { seasons: string }).seasons ?? "[]") as TmdbSeason[]
        for (const s of tmdbSeasons) {
          const re = new RegExp(`^Season${s.season_number}\\.`, "i")
          seasonEntries.push({
            seasonNumber: s.season_number,
            hasPoster: fileList.some((f) => re.test(f)),
          })
        }
      }
    }

    // For unmatched or matched movie: only rows for season files that actually exist
    if (!match || match.mediaType === "movie") {
      for (const f of fileList) {
        const m = SEASON_RE.exec(f)
        if (m) {
          const n = Number(m[1])
          if (!seasonEntries.some((e) => e.seasonNumber === n)) {
            seasonEntries.push({ seasonNumber: n, hasPoster: true })
          }
        }
      }
    }

    // 8. Upsert season_poster_states — full replace
    db.transaction((tx) => {
      tx
        .delete(seasonPosterStates)
        .where(
          and(
            eq(seasonPosterStates.folderId, folderId),
            eq(seasonPosterStates.dirTitle, decodedTitle)
          )
        )
        .run()
      for (const entry of seasonEntries) {
        tx
          .insert(seasonPosterStates)
          .values({
            folderId,
            dirTitle: decodedTitle,
            seasonNumber: entry.seasonNumber,
            hasPoster: entry.hasPoster,
          })
          .run()
      }
    })
  }
  ```

- [ ] **Step 5: Run tests to verify they pass**

  ```bash
  npm run test -- lib/__tests__/media-refresh.test.ts --reporter=verbose 2>&1 | tail -20
  ```

  Expected: 7 passing, 0 failing.

- [ ] **Step 6: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 7: Commit**

  ```bash
  git add lib/__tests__/media-refresh.test.ts lib/media-refresh.ts
  git commit -m "feat: add refreshCardData with tests"
  ```

---

## Task 4: API Route

**Skills:** `next-best-practices`

**Files:**
- Create: `app/api/asset-folders/[id]/posters/[title]/refresh/route.ts`

- [ ] **Step 1: Load skills**

  Read the following skill in full before proceeding:
  - `superpowers:next-best-practices`

- [ ] **Step 2: Create the route**

  The route directory `app/api/asset-folders/[id]/posters/[title]/` already exists (DELETE handler is there). Create `refresh/route.ts` inside it:

  ```ts
  export const dynamic = "force-dynamic"
  import { NextResponse } from "next/server"
  import { refreshCardData, TmdbConfigError, TmdbUpstreamError } from "@/lib/media-refresh"
  import { logger } from "@/lib/logger"

  export async function POST(
    _request: Request,
    { params }: { params: Promise<{ id: string; title: string }> }
  ) {
    const { id, title } = await params

    try {
      await refreshCardData(id, title)
      return new NextResponse(null, { status: 204 })
    } catch (err) {
      if (err instanceof Error) {
        if (err.message === "NOT_FOUND") return new NextResponse(null, { status: 404 })
        if (err.message === "INVALID_PATH")
          return new NextResponse(null, { status: (err as Error & { status: number }).status })
        if (err instanceof TmdbConfigError) return new NextResponse(null, { status: 422 })
        if (err instanceof TmdbUpstreamError) return new NextResponse(null, { status: 502 })
      }
      logger.error({
        msg: "refresh_card_failed",
        folderId: id,
        err: err instanceof Error ? err.message : String(err),
      })
      return new NextResponse(null, { status: 500 })
    }
  }
  ```

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 4: Commit**

  ```bash
  git add app/api/asset-folders/[id]/posters/[title]/refresh/route.ts
  git commit -m "feat: add POST /api/asset-folders/[id]/posters/[title]/refresh"
  ```

---

## Task 5: Frontend Wiring

**Skills:** `tanstack-query`, `shadcn`

**Files:**
- Modify: `components/poster-card.tsx`
- Modify: `components/poster-grid.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:tanstack-query`
  - `superpowers:shadcn`

- [ ] **Step 2: Add `onRefreshData` prop and menu item to `PosterCard`**

  Read `components/poster-card.tsx` in full first.

  **2a. Add `RefreshCw` to the lucide import** (line 4):

  ```ts
  import { ImageOff, Library, Link, MoreHorizontal, Pencil, RefreshCw, Trash2, Unlink } from "lucide-react"
  ```

  **2b. Add `onRefreshData?: () => void` to `PosterCardProps`** (after `onCollectionMatchClick`):

  ```ts
  onRefreshData?: () => void
  ```

  **2c. Destructure `onRefreshData` in the function signature** (alongside other props).

  **2d. Add the menu item** in the first `DropdownMenuGroup` — above the separator, after the Edit Poster item and before the Match/Collection items:

  ```tsx
  <DropdownMenuItem onSelect={onRefreshData}>
    <RefreshCw />
    Refresh Data
  </DropdownMenuItem>
  ```

  The full updated first `DropdownMenuGroup` becomes:

  ```tsx
  <DropdownMenuGroup>
    <DropdownMenuItem disabled onSelect={onEditPoster}>
      <Pencil />
      Edit Poster
    </DropdownMenuItem>
    <DropdownMenuItem onSelect={onRefreshData}>
      <RefreshCw />
      Refresh Data
    </DropdownMenuItem>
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
  </DropdownMenuGroup>
  ```

- [ ] **Step 3: Add `refreshMutation` to `PosterGrid` and wire prop**

  Read `components/poster-grid.tsx` in full first.

  **3a. Add `refreshMutation`** — insert after the existing `deleteMutation` block. `refreshCard` is already in scope (defined earlier in the component via `useCallback`):

  ```ts
  const refreshMutation = useMutation({
    mutationFn: async ({ title }: { title: string }) => {
      const res = await fetch(
        `/api/asset-folders/${folderId}/posters/${encodeURIComponent(title)}/refresh`,
        { method: "POST" }
      )
      if (!res.ok) throw new Error("Refresh failed")
    },
    onSuccess: (_, { title }) => {
      void refreshCard(title)
      toast.success("Data refreshed")
    },
    onError: () => {
      toast.error("Refresh failed")
    },
  })
  ```

  **3b. Pass `onRefreshData` prop** to `<PosterCard>` in the virtualizer render section. The existing `PosterCard` JSX already has many props; add:

  ```tsx
  onRefreshData={() => refreshMutation.mutate({ title: poster.dirTitle })}
  ```

- [ ] **Step 4: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 5: Run lint**

  ```bash
  npm run lint
  ```

  Expected: no errors.

- [ ] **Step 6: Run full test suite to confirm no regressions**

  ```bash
  npm run test 2>&1 | tail -15
  ```

  Expected: all tests pass.

- [ ] **Step 7: Commit**

  ```bash
  git add components/poster-card.tsx components/poster-grid.tsx
  git commit -m "feat: wire Refresh Data menu item to refreshMutation"
  ```
