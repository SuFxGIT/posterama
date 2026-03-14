# Library Sync Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add TMDB metadata matching to poster directories — schema, service layer, API routes, and a frontend match indicator + dialog.

**Architecture:** Two new SQLite tables (`media_items` global TMDB records, `poster_matches` per-folder links). A `lib/tmdb.ts` service encapsulates all TMDB HTTP calls. Three API route files expose search/find/match endpoints. `PosterCard` gains a match indicator icon and a new `MatchDialog` component handles all three dialog flows (auto-confirm, search, matched state).

**Tech Stack:** Drizzle ORM + better-sqlite3, Next.js App Router, TanStack Query v5, shadcn/ui, lucide-react, Zod.

---

## File Map

**Created:**
- `lib/tmdb.ts` — TMDB HTTP service (search, findByImdbId, getMovieDetails, getTvDetails)
- `app/api/tmdb/search/route.ts` — proxy TMDB search
- `app/api/tmdb/find/route.ts` — IMDB ID → TMDB record resolution
- `app/api/asset-folders/[id]/matches/route.ts` — GET / POST / DELETE match endpoints
- `components/match-dialog.tsx` — match dialog (auto-confirm + search + matched state)

**Modified:**
- `lib/schema.ts` — add `mediaItems`, `posterMatches` table definitions
- `lib/db.ts` — add `foreign_keys = ON` pragma
- `lib/utils.ts` — add `ParsedTitle` type + `parseDirectoryTitle` function
- `lib/validators.ts` — add `matchPosterSchema`
- `components/poster-card.tsx` — add match indicator icon + new props
- `components/poster-grid.tsx` — fetch matches query, pass match props, render MatchDialog
- `app/asset-folders/[id]/page.tsx` — pass `folderType` to `PosterGrid`

> **Note:** This project has no unit test framework. Verification is done via `npm run typecheck`, `npm run lint`, and manual smoke testing in the running dev server.

---

## Chunk 1: DB Foundation

### Task 1: Schema additions

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/schema.ts`
- Run: `npx drizzle-kit generate` (generates migration files in `drizzle/migrations/`)

- [ ] **Step 1: Load skills** — Read the `drizzle-orm` skill at `/mnt/user/projects/git/posterama/.agents/skills/drizzle-orm/SKILL.md` in full before proceeding.

- [ ] **Step 2: Add `primaryKey` and `real` to schema imports**

  In `lib/schema.ts`, replace:
  ```typescript
  import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
  ```
  With:
  ```typescript
  import { integer, primaryKey, real, sqliteTable, text } from "drizzle-orm/sqlite-core"
  ```

- [ ] **Step 3: Append `mediaItems` table to `lib/schema.ts`**

  Add after the `parsePlexKeys` export at the end of the file:
  ```typescript
  export const mediaItems = sqliteTable(
    "media_items",
    {
      tmdbId: integer("tmdb_id").notNull(),
      mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
      title: text("title").notNull(),
      originalTitle: text("original_title"),
      year: integer("year"),
      overview: text("overview"),
      tagline: text("tagline"),
      genres: text("genres"), // JSON string: [{id, name}]
      runtime: integer("runtime"),
      voteAverage: real("vote_average"),
      imdbId: text("imdb_id"),
      certification: text("certification"),
      posterPath: text("poster_path"),
      backdropPath: text("backdrop_path"),
      status: text("status"),
      originalLanguage: text("original_language"),
      popularity: real("popularity"),
      numberOfSeasons: integer("number_of_seasons"),
      numberOfEpisodes: integer("number_of_episodes"),
      firstAirDate: text("first_air_date"),
      lastAirDate: text("last_air_date"),
      inProduction: integer("in_production"), // 0 | 1
      networks: text("networks"), // JSON string: [{id, name, logo_path}]
      seasons: text("seasons"),   // JSON string: [{season_number, episode_count, air_date, name}]
      syncedAt: integer("synced_at").notNull().default(sql`(unixepoch() * 1000)`),
    },
    (table) => [primaryKey({ columns: [table.tmdbId, table.mediaType] })]
  )

  export type MediaItem = typeof mediaItems.$inferSelect
  export type NewMediaItem = typeof mediaItems.$inferInsert
  ```

- [ ] **Step 4: Append `posterMatches` table to `lib/schema.ts`**

  Add immediately after the `mediaItems` exports:
  ```typescript
  export const posterMatches = sqliteTable(
    "poster_matches",
    {
      folderId: text("folder_id")
        .notNull()
        .references(() => assetFolders.id, { onDelete: "cascade" }),
      title: text("title").notNull(),
      tmdbId: integer("tmdb_id").notNull(),
      mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
      matchedAt: integer("matched_at").notNull().default(sql`(unixepoch() * 1000)`),
    },
    (table) => [primaryKey({ columns: [table.folderId, table.title] })]
  )

  export type PosterMatch = typeof posterMatches.$inferSelect
  ```

- [ ] **Step 5: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 6: Generate migration**

  ```bash
  npx drizzle-kit generate
  ```
  Expected: a new `.sql` file under `drizzle/migrations/` (e.g., `0004_library_sync.sql`).

- [ ] **Step 7: Inspect the generated migration**

  Open the new `.sql` file. Confirm:
  - `media_items` table exists with a composite `PRIMARY KEY` on `(tmdb_id, media_type)`
  - `poster_matches` table exists with a composite `PRIMARY KEY` on `(folder_id, title)` and a `FOREIGN KEY (folder_id) REFERENCES asset_folders(id) ON DELETE CASCADE`

- [ ] **Step 8: Commit**

  ```bash
  git add lib/schema.ts drizzle/migrations/
  git commit -m "feat: add media_items and poster_matches schema tables"
  ```

---

### Task 2: Enable foreign keys pragma

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/db.ts`

- [ ] **Step 1: Load skills** — Already loaded in Task 1; proceed.

- [ ] **Step 2: Add `foreign_keys = ON` pragma to `lib/db.ts`**

  In `lib/db.ts`, after:
  ```typescript
  sqlite.pragma("journal_mode = WAL")
  ```
  Add:
  ```typescript
  sqlite.pragma("foreign_keys = ON")
  ```

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 4: Commit**

  ```bash
  git add lib/db.ts
  git commit -m "chore: enable SQLite foreign_keys pragma"
  ```

---

## Chunk 2: Service Layer

### Task 3: `parseDirectoryTitle` utility

**Skills:** none

**Files:**
- Modify: `lib/utils.ts`

- [ ] **Step 1: Append `ParsedTitle` type and `parseDirectoryTitle` to `lib/utils.ts`**

  Add at the end of the file:
  ```typescript
  export type ParsedTitle =
    | { strategy: "tmdb-id"; tmdbId: number }
    | { strategy: "imdb-id"; imdbId: string }
    | { strategy: "search"; title: string; year: number }
    | { strategy: "none" }

  const TMDB_ID_RE = /\btmdb-(\d+)\b/i
  const IMDB_ID_RE = /\bimdb-(tt\d+)\b/i
  const DIR_YEAR_RE = /\((\d{4})\)/

  export function parseDirectoryTitle(name: string): ParsedTitle {
    const tmdbMatch = TMDB_ID_RE.exec(name)
    if (tmdbMatch) return { strategy: "tmdb-id", tmdbId: Number(tmdbMatch[1]) }

    const imdbMatch = IMDB_ID_RE.exec(name)
    if (imdbMatch) return { strategy: "imdb-id", imdbId: imdbMatch[1] }

    const yearMatch = DIR_YEAR_RE.exec(name)
    if (yearMatch) {
      const title = name.slice(0, yearMatch.index).trimEnd()
      return { strategy: "search", title, year: Number(yearMatch[1]) }
    }

    return { strategy: "none" }
  }
  ```

  > Note: The constant is named `DIR_YEAR_RE` (not `YEAR_RE`) to avoid shadowing the existing `YEAR_RE` constant in `components/poster-card.tsx`. Since this is in `lib/utils.ts` there's no conflict, but keeping distinct names prevents confusion.

- [ ] **Step 2: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 3: Commit**

  ```bash
  git add lib/utils.ts
  git commit -m "feat: add parseDirectoryTitle utility"
  ```

---

### Task 4: Match validator

**Skills:** none

**Files:**
- Modify: `lib/validators.ts`

- [ ] **Step 1: Add `matchPosterSchema` to `lib/validators.ts`**

  Append at the end of the file:
  ```typescript
  export const matchPosterSchema = z.object({
    title: z.string().min(1, "Title is required"),
    tmdbId: z.number().int().positive("tmdbId must be a positive integer"),
    mediaType: assetFolderTypeSchema,
  })

  export type MatchPosterInput = z.infer<typeof matchPosterSchema>
  ```

- [ ] **Step 2: Run typecheck**

  ```bash
  npm run typecheck
  ```

- [ ] **Step 3: Commit**

  ```bash
  git add lib/validators.ts
  git commit -m "feat: add matchPosterSchema validator"
  ```

---

### Task 5: TMDB service layer

**Skills:** `nextjs-app-router-fundamentals`

**Files:**
- Create: `lib/tmdb.ts`

- [ ] **Step 1: Load skills** — Read the `nextjs-app-router-fundamentals` skill at `/mnt/user/projects/git/posterama/.agents/skills/nextjs-app-router-fundamentals/SKILL.md` in full before proceeding.

- [ ] **Step 2: Create `lib/tmdb.ts`**

  ```typescript
  // lib/tmdb.ts
  // Server-only module — never import in Client Components.

  const TMDB_BASE = "https://api.themoviedb.org"

  export class TmdbConfigError extends Error {
    constructor() {
      super("TMDB API key is not configured")
    }
  }

  export class TmdbUpstreamError extends Error {
    readonly notFound: boolean
    constructor(public readonly status: number) {
      super(`TMDB returned HTTP ${status}`)
      this.notFound = status === 404
    }
  }

  export type TmdbSearchResult = {
    tmdbId: number
    mediaType: "movie" | "tv"
    title: string
    originalTitle: string
    year: number | null
    overview: string
    posterPath: string | null
    voteAverage: number
  }

  export type TmdbMovieDetails = {
    tmdbId: number
    mediaType: "movie"
    title: string
    originalTitle: string
    year: number | null
    overview: string
    tagline: string | null
    genres: string // JSON: [{id, name}]
    runtime: number | null
    voteAverage: number
    imdbId: string | null
    certification: string | null
    posterPath: string | null
    backdropPath: string | null
    status: string | null
    originalLanguage: string
    popularity: number
    syncedAt: number
  }

  export type TmdbTvDetails = {
    tmdbId: number
    mediaType: "tv"
    title: string
    originalTitle: string
    year: number | null
    overview: string
    tagline: null
    genres: string // JSON: [{id, name}]
    runtime: number | null
    voteAverage: number
    imdbId: string | null
    certification: string | null
    posterPath: string | null
    backdropPath: string | null
    status: string | null
    originalLanguage: string
    popularity: number
    numberOfSeasons: number | null
    numberOfEpisodes: number | null
    firstAirDate: string | null
    lastAirDate: string | null
    inProduction: number // 0 | 1
    networks: string // JSON: [{id, name, logo_path}]
    seasons: string  // JSON: [{season_number, episode_count, air_date, name}]
    syncedAt: number
  }

  async function tmdbFetch(
    path: string,
    params: Record<string, string>,
    apiKey: string
  ): Promise<unknown> {
    if (!apiKey) throw new TmdbConfigError()
    const url = new URL(`${TMDB_BASE}${path}`)
    url.searchParams.set("api_key", apiKey)
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, v)
    }
    const res = await fetch(url.toString())
    if (!res.ok) throw new TmdbUpstreamError(res.status)
    return res.json() as Promise<unknown>
  }

  export async function searchMovies(
    query: string,
    year: number | undefined,
    apiKey: string
  ): Promise<TmdbSearchResult[]> {
    const params: Record<string, string> = { query }
    if (year != null) params.year = String(year)
    const data = await tmdbFetch("/3/search/movie", params, apiKey)
    const results = (data as { results: Record<string, unknown>[] }).results ?? []
    return results.map((r) => ({
      tmdbId: r.id as number,
      mediaType: "movie" as const,
      title: (r.title as string) ?? "",
      originalTitle: (r.original_title as string) ?? "",
      year: r.release_date ? Number((r.release_date as string).slice(0, 4)) : null,
      overview: (r.overview as string) ?? "",
      posterPath: (r.poster_path as string | null) ?? null,
      voteAverage: (r.vote_average as number) ?? 0,
    }))
  }

  export async function searchTv(
    query: string,
    year: number | undefined,
    apiKey: string
  ): Promise<TmdbSearchResult[]> {
    const params: Record<string, string> = { query }
    if (year != null) params.first_air_date_year = String(year)
    const data = await tmdbFetch("/3/search/tv", params, apiKey)
    const results = (data as { results: Record<string, unknown>[] }).results ?? []
    return results.map((r) => ({
      tmdbId: r.id as number,
      mediaType: "tv" as const,
      title: (r.name as string) ?? "",
      originalTitle: (r.original_name as string) ?? "",
      year: r.first_air_date ? Number((r.first_air_date as string).slice(0, 4)) : null,
      overview: (r.overview as string) ?? "",
      posterPath: (r.poster_path as string | null) ?? null,
      voteAverage: (r.vote_average as number) ?? 0,
    }))
  }

  export async function findByImdbId(
    imdbId: string,
    mediaType: "movie" | "tv",
    apiKey: string
  ): Promise<TmdbSearchResult> {
    const data = await tmdbFetch(
      `/3/find/${encodeURIComponent(imdbId)}`,
      { external_source: "imdb_id" },
      apiKey
    )
    const payload = data as {
      movie_results: Record<string, unknown>[]
      tv_results: Record<string, unknown>[]
    }
    if (mediaType === "movie") {
      const r = payload.movie_results[0]
      if (!r) throw new TmdbUpstreamError(404)
      return {
        tmdbId: r.id as number,
        mediaType: "movie",
        title: (r.title as string) ?? "",
        originalTitle: (r.original_title as string) ?? "",
        year: r.release_date ? Number((r.release_date as string).slice(0, 4)) : null,
        overview: (r.overview as string) ?? "",
        posterPath: (r.poster_path as string | null) ?? null,
        voteAverage: (r.vote_average as number) ?? 0,
      }
    } else {
      const r = payload.tv_results[0]
      if (!r) throw new TmdbUpstreamError(404)
      return {
        tmdbId: r.id as number,
        mediaType: "tv",
        title: (r.name as string) ?? "",
        originalTitle: (r.original_name as string) ?? "",
        year: r.first_air_date ? Number((r.first_air_date as string).slice(0, 4)) : null,
        overview: (r.overview as string) ?? "",
        posterPath: (r.poster_path as string | null) ?? null,
        voteAverage: (r.vote_average as number) ?? 0,
      }
    }
  }

  function extractUsCertMovie(releaseDates: unknown): string | null {
    const rd = releaseDates as {
      results?: { iso_3166_1: string; release_dates: { certification: string }[] }[]
    }
    return rd.results?.find((r) => r.iso_3166_1 === "US")
      ?.release_dates.find((d) => d.certification)?.certification ?? null
  }

  function extractUsCertTv(contentRatings: unknown): string | null {
    const cr = contentRatings as {
      results?: { iso_3166_1: string; rating: string }[]
    }
    return cr.results?.find((r) => r.iso_3166_1 === "US")?.rating ?? null
  }

  export async function getMovieDetails(
    tmdbId: number,
    apiKey: string
  ): Promise<TmdbMovieDetails> {
    const data = await tmdbFetch(
      `/3/movie/${tmdbId}`,
      { append_to_response: "release_dates,external_ids" },
      apiKey
    )
    const m = data as Record<string, unknown>
    return {
      tmdbId: m.id as number,
      mediaType: "movie",
      title: (m.title as string) ?? "",
      originalTitle: (m.original_title as string) ?? "",
      year: m.release_date ? Number((m.release_date as string).slice(0, 4)) : null,
      overview: (m.overview as string) ?? "",
      tagline: (m.tagline as string | null) ?? null,
      genres: JSON.stringify((m.genres as unknown[]) ?? []),
      runtime: (m.runtime as number | null) ?? null,
      voteAverage: (m.vote_average as number) ?? 0,
      imdbId: ((m.external_ids as Record<string, string> | null)?.imdb_id) ?? null,
      certification: extractUsCertMovie(m.release_dates),
      posterPath: (m.poster_path as string | null) ?? null,
      backdropPath: (m.backdrop_path as string | null) ?? null,
      status: (m.status as string | null) ?? null,
      originalLanguage: (m.original_language as string) ?? "",
      popularity: (m.popularity as number) ?? 0,
      syncedAt: Date.now(),
    }
  }

  export async function getTvDetails(
    tmdbId: number,
    apiKey: string
  ): Promise<TmdbTvDetails> {
    const data = await tmdbFetch(
      `/3/tv/${tmdbId}`,
      { append_to_response: "content_ratings,external_ids" },
      apiKey
    )
    const t = data as Record<string, unknown>
    const runTimes = t.episode_run_time as number[] | null
    return {
      tmdbId: t.id as number,
      mediaType: "tv",
      title: (t.name as string) ?? "",
      originalTitle: (t.original_name as string) ?? "",
      year: t.first_air_date ? Number((t.first_air_date as string).slice(0, 4)) : null,
      overview: (t.overview as string) ?? "",
      tagline: null,
      genres: JSON.stringify((t.genres as unknown[]) ?? []),
      runtime: Array.isArray(runTimes) && runTimes.length > 0 ? runTimes[0]! : null,
      voteAverage: (t.vote_average as number) ?? 0,
      imdbId: ((t.external_ids as Record<string, string> | null)?.imdb_id) ?? null,
      certification: extractUsCertTv(t.content_ratings),
      posterPath: (t.poster_path as string | null) ?? null,
      backdropPath: (t.backdrop_path as string | null) ?? null,
      status: (t.status as string | null) ?? null,
      originalLanguage: (t.original_language as string) ?? "",
      popularity: (t.popularity as number) ?? 0,
      numberOfSeasons: (t.number_of_seasons as number | null) ?? null,
      numberOfEpisodes: (t.number_of_episodes as number | null) ?? null,
      firstAirDate: (t.first_air_date as string | null) ?? null,
      lastAirDate: (t.last_air_date as string | null) ?? null,
      inProduction: (t.in_production as boolean) ? 1 : 0,
      networks: JSON.stringify((t.networks as unknown[]) ?? []),
      seasons: JSON.stringify((t.seasons as unknown[]) ?? []),
      syncedAt: Date.now(),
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
  git add lib/tmdb.ts
  git commit -m "feat: add TMDB service layer (search, findByImdbId, getMovieDetails, getTvDetails)"
  ```

---

## Chunk 3: API Routes

### Task 6: `GET /api/tmdb/search`

**Skills:** `nextjs-app-router-fundamentals`

**Files:**
- Create: `app/api/tmdb/search/route.ts`

- [ ] **Step 1: Load skills** — Already loaded this chunk; proceed.

- [ ] **Step 2: Create `app/api/tmdb/search/route.ts`**

  ```typescript
  export const dynamic = "force-dynamic"
  import { NextResponse } from "next/server"
  import { getSettings } from "@/lib/db"
  import { searchMovies, searchTv, TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"

  export async function GET(request: Request) {
    try {
      const { searchParams } = new URL(request.url)
      const q = searchParams.get("q")
      const type = searchParams.get("type")
      const yearRaw = searchParams.get("year")

      if (!q || !type) {
        return NextResponse.json({ error: "q and type are required" }, { status: 400 })
      }
      if (type !== "movie" && type !== "tv") {
        return NextResponse.json({ error: "type must be movie or tv" }, { status: 400 })
      }

      const year = yearRaw ? Number(yearRaw) : undefined
      const settings = getSettings()
      const apiKey = settings?.tmdbApiKey ?? ""

      const results =
        type === "movie"
          ? await searchMovies(q, year, apiKey)
          : await searchTv(q, year, apiKey)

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

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```

- [ ] **Step 4: Commit**

  ```bash
  git add app/api/tmdb/search/route.ts
  git commit -m "feat: add GET /api/tmdb/search route"
  ```

---

### Task 7: `GET /api/tmdb/find`

**Skills:** `nextjs-app-router-fundamentals`

**Files:**
- Create: `app/api/tmdb/find/route.ts`

- [ ] **Step 1: Load skills** — Already loaded this chunk; proceed.

- [ ] **Step 2: Create `app/api/tmdb/find/route.ts`**

  ```typescript
  export const dynamic = "force-dynamic"
  import { NextResponse } from "next/server"
  import { getSettings } from "@/lib/db"
  import { findByImdbId, TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"

  export async function GET(request: Request) {
    try {
      const { searchParams } = new URL(request.url)
      const imdbId = searchParams.get("imdb_id")
      const type = searchParams.get("type")

      if (!imdbId || !type) {
        return NextResponse.json({ error: "imdb_id and type are required" }, { status: 400 })
      }
      if (type !== "movie" && type !== "tv") {
        return NextResponse.json({ error: "type must be movie or tv" }, { status: 400 })
      }

      const settings = getSettings()
      const apiKey = settings?.tmdbApiKey ?? ""

      const result = await findByImdbId(imdbId, type, apiKey)
      return NextResponse.json(result)
    } catch (err) {
      if (err instanceof TmdbConfigError) {
        return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 422 })
      }
      if (err instanceof TmdbUpstreamError) {
        if (err.notFound) {
          return NextResponse.json({ error: "IMDB ID not found on TMDB" }, { status: 400 })
        }
        return NextResponse.json({ error: "TMDB request failed" }, { status: 502 })
      }
      return NextResponse.json({ error: "Internal server error" }, { status: 500 })
    }
  }
  ```

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```

- [ ] **Step 4: Commit**

  ```bash
  git add app/api/tmdb/find/route.ts
  git commit -m "feat: add GET /api/tmdb/find route"
  ```

---

### Task 8: `/api/asset-folders/[id]/matches` — GET, POST, DELETE

**Skills:** `nextjs-app-router-fundamentals`, `drizzle-orm`

**Files:**
- Create: `app/api/asset-folders/[id]/matches/route.ts`

- [ ] **Step 1: Load skills** — Read `nextjs-app-router-fundamentals` (already loaded) and `drizzle-orm` at `/mnt/user/projects/git/posterama/.agents/skills/drizzle-orm/SKILL.md` in full before proceeding.

- [ ] **Step 2: Create `app/api/asset-folders/[id]/matches/route.ts`**

  ```typescript
  export const dynamic = "force-dynamic"
  import { NextResponse } from "next/server"
  import { and, eq } from "drizzle-orm"
  import { db, getAssetFolderById, getSettings } from "@/lib/db"
  import { mediaItems, posterMatches } from "@/lib/schema"
  import { matchPosterSchema } from "@/lib/validators"
  import { getMovieDetails, getTvDetails, TmdbConfigError, TmdbUpstreamError } from "@/lib/tmdb"
  import { logger } from "@/lib/logger"

  type MatchResponse = {
    tmdbId: number
    mediaType: "movie" | "tv"
    title: string
    year: number | null
    genres: { id: number; name: string }[]
    certification: string | null
    voteAverage: number
    posterPath: string | null
  }

  // GET /api/asset-folders/[id]/matches
  // Returns Record<dirTitle, MatchResponse> for all matched posters in this folder.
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
          mediaType: row.mediaType as "movie" | "tv",
          title: row.mediaTitle,
          year: row.year,
          genres: row.genres
            ? (JSON.parse(row.genres) as { id: number; name: string }[])
            : [],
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
  // Body: { title, tmdbId, mediaType }
  // Fetches full TMDB details, upserts media_items + poster_matches in a transaction.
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

      if (mediaType !== folder.type) {
        return NextResponse.json(
          { error: `Media type mismatch: folder is ${folder.type}` },
          { status: 400 }
        )
      }

      const settings = getSettings()
      const apiKey = settings?.tmdbApiKey ?? ""

      const details =
        mediaType === "movie"
          ? await getMovieDetails(tmdbId, apiKey)
          : await getTvDetails(tmdbId, apiKey)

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
          .values({ folderId: id, title, tmdbId, mediaType, matchedAt: now })
          .onConflictDoUpdate({
            target: [posterMatches.folderId, posterMatches.title],
            set: { tmdbId, mediaType, matchedAt: now },
          })
          .run()
      })

      const response: MatchResponse = {
        tmdbId: details.tmdbId,
        mediaType: details.mediaType,
        title: details.title,
        year: details.year,
        genres: JSON.parse(details.genres) as { id: number; name: string }[],
        certification: details.certification,
        voteAverage: details.voteAverage,
        posterPath: details.posterPath,
      }

      logger.info({ msg: "poster_matched", folderId: id, title, tmdbId, mediaType })
      return NextResponse.json(response)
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
  // Removes the poster_matches row for this folder+title. Does not touch media_items.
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

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 4: Manual smoke test**

  With the dev server running:
  - `GET /api/asset-folders/<id>/matches` → `{}` (empty record for a new folder)
  - `POST /api/asset-folders/<id>/matches` with `{ "title": "Dune (2021)", "tmdbId": 438631, "mediaType": "movie" }` → response with `genres`, `certification`, etc.
  - `GET /api/asset-folders/<id>/matches` again → `{ "Dune (2021)": { ... } }`
  - `DELETE /api/asset-folders/<id>/matches?title=Dune%20(2021)` → 204 No Content

- [ ] **Step 5: Commit**

  ```bash
  git add app/api/asset-folders/[id]/matches/route.ts
  git commit -m "feat: add GET/POST/DELETE /api/asset-folders/[id]/matches"
  ```

---

## Chunk 4: Frontend

### Task 9: Poster card match indicator

**Skills:** `shadcn`

**Files:**
- Modify: `components/poster-card.tsx`

- [ ] **Step 1: Load skills** — Read the `shadcn` skill at `/mnt/user/projects/git/posterama/.agents/skills/shadcn/SKILL.md` in full before proceeding.

- [ ] **Step 2: Add `Link` and `Unlink` to lucide imports**

  In `components/poster-card.tsx`, replace:
  ```typescript
  import { ImageOff, MoreHorizontal, Pencil, Trash2 } from "lucide-react"
  ```
  With:
  ```typescript
  import { ImageOff, Link, MoreHorizontal, Pencil, Trash2, Unlink } from "lucide-react"
  ```

- [ ] **Step 3: Extend `PosterCardProps` with match props**

  Replace the existing `PosterCardProps` type:
  ```typescript
  type PosterCardProps = {
    title: string
    thumbUrl: string
    cardWidth: number
    hasPoster: boolean
    onDeleteFolder?: () => void
    onEditPoster?: () => void
  }
  ```
  With:
  ```typescript
  type PosterCardProps = {
    title: string
    thumbUrl: string
    cardWidth: number
    hasPoster: boolean
    onDeleteFolder?: () => void
    onEditPoster?: () => void
    isMatchEligible?: boolean  // false or undefined → no indicator shown
    isMatched?: boolean        // true → Link icon; false → Unlink icon
    onMatchClick?: () => void  // opens match dialog
  }
  ```

- [ ] **Step 4: Destructure new props in the function signature**

  Replace:
  ```typescript
  export function PosterCard({ title, thumbUrl, cardWidth, hasPoster, onDeleteFolder, onEditPoster }: PosterCardProps) {
  ```
  With:
  ```typescript
  export function PosterCard({
    title, thumbUrl, cardWidth, hasPoster,
    onDeleteFolder, onEditPoster,
    isMatchEligible, isMatched, onMatchClick,
  }: PosterCardProps) {
  ```

- [ ] **Step 5: Add match indicator button to the metadata strip**

  In the metadata section, locate the `<div className="flex items-center gap-1">` that wraps the `<Badge>` and `<DropdownMenu>`. Insert the match button immediately **before** `<DropdownMenu>`:

  ```tsx
  {isMatchEligible && (
    <button
      type="button"
      onClick={onMatchClick}
      className={cn(
        "flex size-5 items-center justify-center rounded transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        isMatched ? "text-foreground" : "text-muted-foreground"
      )}
      aria-label={isMatched ? "Matched — click to manage" : "Not matched — click to match"}
    >
      {isMatched ? <Link className="size-3.5" /> : <Unlink className="size-3.5" />}
    </button>
  )}
  ```

- [ ] **Step 6: Run typecheck**

  ```bash
  npm run typecheck
  ```

- [ ] **Step 7: Commit**

  ```bash
  git add components/poster-card.tsx
  git commit -m "feat: add match indicator icon to PosterCard"
  ```

---

### Task 10: Match dialog component

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Create: `components/match-dialog.tsx`

- [ ] **Step 1: Load skills** — Read the `tanstack-query` skill at `/mnt/user/projects/git/posterama/.agents/skills/tanstack-query/SKILL.md` in full. `shadcn` already loaded; proceed.

- [ ] **Step 2: Create `components/match-dialog.tsx`**

  ```tsx
  "use client"

  import * as React from "react"
  import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
  import { toast } from "sonner"
  import { ImageOff } from "lucide-react"
  import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
  } from "@/components/ui/dialog"
  import { Button } from "@/components/ui/button"
  import { Input } from "@/components/ui/input"
  import { Skeleton } from "@/components/ui/skeleton"
  import type { ParsedTitle } from "@/lib/utils"

  type TmdbResult = {
    tmdbId: number
    mediaType: "movie" | "tv"
    title: string
    year: number | null
    posterPath: string | null
    voteAverage: number
  }

  type MatchResult = {
    tmdbId: number
    mediaType: "movie" | "tv"
    title: string
    year: number | null
    certification: string | null
    voteAverage: number
    posterPath: string | null
  }

  type MatchDialogProps = {
    open: boolean
    onOpenChange: (open: boolean) => void
    dirTitle: string           // raw filesystem directory name
    folderId: string
    folderType: "movie" | "tv"
    parsedTitle: ParsedTitle
    currentMatch: MatchResult | null
  }

  type DialogMode = "matched" | "auto-confirm" | "search"

  const POSTER_BASE = "https://image.tmdb.org/t/p/w92"

  async function fetchSearch(
    q: string,
    type: string,
    year?: number
  ): Promise<TmdbResult[]> {
    const params = new URLSearchParams({ q, type })
    if (year != null) params.set("year", String(year))
    const res = await fetch(`/api/tmdb/search?${params.toString()}`)
    if (!res.ok) throw new Error("Search failed")
    return res.json() as Promise<TmdbResult[]>
  }

  async function fetchFindByImdb(imdbId: string, type: string): Promise<TmdbResult> {
    const params = new URLSearchParams({ imdb_id: imdbId, type })
    const res = await fetch(`/api/tmdb/find?${params.toString()}`)
    if (!res.ok) throw new Error("IMDB lookup failed")
    return res.json() as Promise<TmdbResult>
  }

  async function postMatch(
    folderId: string,
    payload: { title: string; tmdbId: number; mediaType: string }
  ): Promise<MatchResult> {
    const res = await fetch(`/api/asset-folders/${folderId}/matches`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
    if (!res.ok) throw new Error("Failed to save match")
    return res.json() as Promise<MatchResult>
  }

  async function deleteMatch(folderId: string, title: string): Promise<void> {
    const res = await fetch(
      `/api/asset-folders/${folderId}/matches?title=${encodeURIComponent(title)}`,
      { method: "DELETE" }
    )
    if (!res.ok) throw new Error("Failed to remove match")
  }

  function PosterThumb({ posterPath, title }: { posterPath: string | null; title: string }) {
    return posterPath ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`${POSTER_BASE}${posterPath}`}
        alt={title}
        className="h-20 w-[53px] shrink-0 rounded object-cover"
      />
    ) : (
      <div className="flex h-20 w-[53px] shrink-0 items-center justify-center rounded bg-muted">
        <ImageOff className="size-4 text-muted-foreground" aria-hidden="true" />
      </div>
    )
  }

  function ResultRow({
    result,
    onSelect,
    disabled,
  }: {
    result: TmdbResult
    onSelect: () => void
    disabled: boolean
  }) {
    return (
      <button
        type="button"
        onClick={onSelect}
        disabled={disabled}
        className="flex w-full items-center gap-3 rounded-md p-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
      >
        <PosterThumb posterPath={result.posterPath} title={result.title} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{result.title}</p>
          <p className="text-xs text-muted-foreground">
            {result.year ?? "Unknown year"} · ★ {result.voteAverage.toFixed(1)}
          </p>
        </div>
      </button>
    )
  }

  export function MatchDialog({
    open,
    onOpenChange,
    dirTitle,
    folderId,
    folderType,
    parsedTitle,
    currentMatch,
  }: MatchDialogProps) {
    const qc = useQueryClient()

    const initialMode = (): DialogMode => {
      if (currentMatch !== null) return "matched"
      if (parsedTitle.strategy === "tmdb-id" || parsedTitle.strategy === "imdb-id")
        return "auto-confirm"
      return "search"
    }

    const [mode, setMode] = React.useState<DialogMode>(initialMode)
    const [searchInput, setSearchInput] = React.useState(
      parsedTitle.strategy === "search" ? parsedTitle.title : ""
    )
    const [debouncedInput, setDebouncedInput] = React.useState(searchInput)
    const [userHasEdited, setUserHasEdited] = React.useState(false)

    // Reset state each time the dialog opens
    React.useEffect(() => {
      if (!open) return
      setMode(initialMode())
      const initial = parsedTitle.strategy === "search" ? parsedTitle.title : ""
      setSearchInput(initial)
      setDebouncedInput(initial)
      setUserHasEdited(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open])

    React.useEffect(() => {
      const id = setTimeout(() => setDebouncedInput(searchInput), 250)
      return () => clearTimeout(id)
    }, [searchInput])

    // IMDB ID resolution query (auto-confirm, imdb-id strategy only)
    const imdbQuery = useQuery({
      queryKey: ["tmdb-find", parsedTitle.strategy === "imdb-id" ? parsedTitle.imdbId : null, folderType],
      queryFn: () =>
        parsedTitle.strategy === "imdb-id"
          ? fetchFindByImdb(parsedTitle.imdbId, folderType)
          : Promise.reject(new Error("not imdb-id")),
      enabled: open && mode === "auto-confirm" && parsedTitle.strategy === "imdb-id",
      retry: false,
    })

    // Search query (debounced, search mode only)
    const searchYear =
      !userHasEdited && parsedTitle.strategy === "search" ? parsedTitle.year : undefined

    const searchQuery = useQuery({
      queryKey: ["tmdb-search", debouncedInput, folderType, searchYear],
      queryFn: () => fetchSearch(debouncedInput, folderType, searchYear),
      enabled: open && mode === "search" && debouncedInput.length > 0,
      staleTime: 60_000,
    })

    const matchMutation = useMutation({
      mutationFn: (result: TmdbResult) =>
        postMatch(folderId, {
          title: dirTitle,
          tmdbId: result.tmdbId,
          mediaType: result.mediaType,
        }),
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: ["matches", folderId] })
        toast.success("Match saved")
        onOpenChange(false)
      },
      onError: () => toast.error("Failed to save match"),
    })

    const unmatchMutation = useMutation({
      mutationFn: () => deleteMatch(folderId, dirTitle),
      onSuccess: () => {
        void qc.invalidateQueries({ queryKey: ["matches", folderId] })
        toast.success("Match removed")
        onOpenChange(false)
      },
      onError: () => toast.error("Failed to remove match"),
    })

    const isPending = matchMutation.isPending || unmatchMutation.isPending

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

    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="truncate pr-6 text-sm">{dirTitle}</DialogTitle>
          </DialogHeader>

          {/* ── Matched state ──────────────────────────────────────── */}
          {mode === "matched" && currentMatch !== null && (
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-3 rounded-md border p-3">
                <PosterThumb posterPath={currentMatch.posterPath} title={currentMatch.title} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{currentMatch.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {currentMatch.year ?? "Unknown year"}
                    {currentMatch.certification ? ` · ${currentMatch.certification}` : ""}
                    {" · ★ "}
                    {currentMatch.voteAverage.toFixed(1)}
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => unmatchMutation.mutate()}
                  disabled={isPending}
                >
                  Remove match
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setMode("search")}
                  disabled={isPending}
                >
                  Change match
                </Button>
              </div>
            </div>
          )}

          {/* ── Auto-confirm (tmdb-id or imdb-id strategy) ─────────── */}
          {mode === "auto-confirm" && (
            <div className="flex flex-col gap-4">
              {parsedTitle.strategy === "imdb-id" && imdbQuery.isLoading ? (
                <div className="flex items-center gap-3 rounded-md border p-3">
                  <Skeleton className="h-20 w-[53px] shrink-0 rounded" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-3 w-1/2" />
                  </div>
                </div>
              ) : parsedTitle.strategy === "imdb-id" && imdbQuery.isError ? (
                <p className="text-sm text-destructive">
                  Could not resolve IMDB ID. Try searching instead.
                </p>
              ) : autoConfirmResult ? (
                <div className="flex items-center gap-3 rounded-md border p-3">
                  <PosterThumb posterPath={autoConfirmResult.posterPath} title={autoConfirmResult.title} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{autoConfirmResult.title}</p>
                    {autoConfirmResult.year && (
                      <p className="text-xs text-muted-foreground">{autoConfirmResult.year}</p>
                    )}
                  </div>
                </div>
              ) : null}
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setMode("search")}
                  disabled={isPending || (parsedTitle.strategy === "imdb-id" && imdbQuery.isLoading)}
                >
                  Search instead
                </Button>
                <Button
                  size="sm"
                  onClick={() => autoConfirmResult && matchMutation.mutate(autoConfirmResult)}
                  disabled={
                    isPending ||
                    !autoConfirmResult ||
                    (parsedTitle.strategy === "imdb-id" && (imdbQuery.isLoading || imdbQuery.isError))
                  }
                >
                  {matchMutation.isPending ? "Saving…" : "Confirm match"}
                </Button>
              </div>
            </div>
          )}

          {/* ── Search flow ─────────────────────────────────────────── */}
          {mode === "search" && (
            <div className="flex flex-col gap-3">
              <Input
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value)
                  setUserHasEdited(true)
                }}
                placeholder="Search TMDB…"
                autoFocus
              />
              <div className="max-h-72 overflow-y-auto">
                {searchQuery.isLoading && (
                  <div className="space-y-1 p-1">
                    {[...Array(3)].map((_, i) => (
                      <div key={i} className="flex items-center gap-3 p-2">
                        <Skeleton className="h-20 w-[53px] shrink-0 rounded" />
                        <div className="flex-1 space-y-2">
                          <Skeleton className="h-4 w-3/4" />
                          <Skeleton className="h-3 w-1/2" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {!searchQuery.isLoading && searchQuery.data?.length === 0 && (
                  <p className="py-4 text-center text-sm text-muted-foreground">
                    No results found — try adjusting your search
                  </p>
                )}
                {searchQuery.data?.map((result) => (
                  <ResultRow
                    key={result.tmdbId}
                    result={result}
                    onSelect={() => matchMutation.mutate(result)}
                    disabled={isPending}
                  />
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    )
  }
  ```

- [ ] **Step 3: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 4: Commit**

  ```bash
  git add components/match-dialog.tsx
  git commit -m "feat: add MatchDialog component"
  ```

---

### Task 11: Integrate matches into PosterGrid

**Skills:** `tanstack-query`, `shadcn`

**Files:**
- Modify: `components/poster-grid.tsx`
- Modify: `app/asset-folders/[id]/page.tsx`

- [ ] **Step 1: Load skills** — `tanstack-query` and `shadcn` already loaded in Task 10; proceed.

- [ ] **Step 2: Add imports to `components/poster-grid.tsx`**

  Add these imports alongside the existing ones:
  ```typescript
  import { MatchDialog } from "@/components/match-dialog"
  import { parseDirectoryTitle } from "@/lib/utils"
  ```

- [ ] **Step 3: Add `MatchEntry` type and `fetchMatches` function at module level**

  Add these at module level (after the existing `deletePosterTitle` function, before `PosterGrid`):
  ```typescript
  type MatchEntry = {
    tmdbId: number
    mediaType: "movie" | "tv"
    title: string
    year: number | null
    genres: { id: number; name: string }[]
    certification: string | null
    voteAverage: number
    posterPath: string | null
  }

  async function fetchMatches(folderId: string): Promise<Record<string, MatchEntry>> {
    const res = await fetch(`/api/asset-folders/${folderId}/matches`)
    if (!res.ok) throw new Error("Failed to load matches")
    return res.json() as Promise<Record<string, MatchEntry>>
  }
  ```

- [ ] **Step 4: Add `folderType` to `PosterGridProps`**

  Replace:
  ```typescript
  type PosterGridProps = {
    folderId: string
  }
  ```
  With:
  ```typescript
  type PosterGridProps = {
    folderId: string
    folderType: "movie" | "tv"
  }
  ```

  Update the function signature:
  ```typescript
  export function PosterGrid({ folderId, folderType }: PosterGridProps) {
  ```

- [ ] **Step 5: Add matches query + dialog state inside `PosterGrid`**

  Add these after the existing `useQuery` for posters (the one with `queryKey: ["posters", folderId]`):
  ```typescript
  const { data: matches = {} } = useQuery<Record<string, MatchEntry>>({
    queryKey: ["matches", folderId],
    queryFn: () => fetchMatches(folderId),
    staleTime: 5 * 60 * 1000,
  })

  const [matchDialogTitle, setMatchDialogTitle] = React.useState<string | null>(null)
  ```

- [ ] **Step 6: Pass match props to `PosterCard`**

  In the `virtualizer.getVirtualItems().map(...)` block, replace the existing `<PosterCard ... />` with:
  ```tsx
  <PosterCard
    title={poster.title}
    thumbUrl={poster.thumbUrl}
    cardWidth={cardWidth}
    hasPoster={poster.hasPoster}
    onDeleteFolder={() => setPendingDelete(poster.title)}
    isMatchEligible={parseDirectoryTitle(poster.title).strategy !== "none"}
    isMatched={poster.title in matches}
    onMatchClick={() => setMatchDialogTitle(poster.title)}
  />
  ```

- [ ] **Step 7: Render `MatchDialog` after the `AlertDialog` (delete confirmation)**

  Add immediately after the closing `</AlertDialog>` tag:
  ```tsx
  {matchDialogTitle !== null && (
    <MatchDialog
      open={matchDialogTitle !== null}
      onOpenChange={(open) => { if (!open) setMatchDialogTitle(null) }}
      dirTitle={matchDialogTitle}
      folderId={folderId}
      folderType={folderType}
      parsedTitle={parseDirectoryTitle(matchDialogTitle)}
      currentMatch={matches[matchDialogTitle] ?? null}
    />
  )}
  ```

- [ ] **Step 8: Pass `folderType` from `app/asset-folders/[id]/page.tsx`**

  In `app/asset-folders/[id]/page.tsx`, replace:
  ```tsx
  <PosterGrid folderId={id} />
  ```
  With:
  ```tsx
  <PosterGrid folderId={id} folderType={folder.type} />
  ```

- [ ] **Step 9: Run typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: no errors.

- [ ] **Step 10: Run lint**

  ```bash
  npm run lint
  ```
  Expected: no errors.

- [ ] **Step 11: Manual end-to-end test**

  With dev server running (`npm run dev` or via Docker on port 5174):
  1. Navigate to any folder with poster directories.
  2. Cards with a year or embedded ID in their title show an `Unlink` icon in the metadata strip. Cards with no year and no ID show no icon.
  3. Clicking the icon on an unmatched eligible card opens `MatchDialog`.
  4. For a `search`-strategy card: search box is pre-filled with the parsed title. Results appear. Click a result → match saves, icon becomes `Link`.
  5. For a `tmdb-id` or `imdb-id` card: dialog opens with auto-confirm flow. Clicking "Confirm match" saves. Clicking "Search instead" drops into search mode.
  6. Clicking a matched card's icon: matched state shows title, year, cert, rating with "Change match" and "Remove match" buttons.
  7. "Remove match" calls DELETE → 204 → card reverts to `Unlink`.
  8. Deleting the asset folder: confirm `poster_matches` rows cascade-delete (query the DB: `SELECT * FROM poster_matches WHERE folder_id = '<id>'` should return nothing).

- [ ] **Step 12: Commit**

  ```bash
  git add components/poster-grid.tsx app/asset-folders/[id]/page.tsx
  git commit -m "feat: integrate match dialog and indicators into PosterGrid"
  ```
