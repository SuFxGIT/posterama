# Library Sync — Design Spec

**Date:** 2026-03-14  
**Status:** Ready for Planning  
**Scope:** TMDB metadata enrichment for poster directories (no image generation)

---

## 1. Overview

Posterama's poster grid currently shows folder names and thumbnails but has no structured metadata (genres, ratings, age certification, etc.). This feature introduces a **Library Sync** system that allows users to manually match each movie/TV poster directory to a TMDB record, persisting rich metadata to the database for future use in conditional template rendering (e.g., genre-based overlay selection).

### Goals
- Store TMDB metadata for movies and TV shows in the database
- Allow users to manually match a poster directory to a TMDB result
- De-duplicate: one global media record per TMDB title (shared across all asset folders)
- Lay the groundwork for future conditional poster generation (genre overlays, rating badges, etc.)

### Non-goals (explicitly deferred)
- Auto-matching (no background matching; always manual)
- Image/poster generation from metadata
- Syncing metadata updates from TMDB (once matched, data is static until re-matched)
- Batch-matching an entire folder at once (see Section 10)

---

## 2. Data Model

### `media_items` table — Global TMDB records

One row per unique TMDB entity (`tmdb_id + media_type`). All asset folders that contain the same movie/show reference this single row.

| Column | Type | Notes |
|---|---|---|
| `tmdb_id` | INTEGER | TMDB numeric ID |
| `media_type` | TEXT | `'movie'` or `'tv'` |
| `title` | TEXT | Localised title |
| `original_title` | TEXT | |
| `year` | INTEGER | Release/first-air year |
| `overview` | TEXT | |
| `tagline` | TEXT | Movie tagline (movie only) |
| `genres` | TEXT | JSON: `[{id, name}]` |
| `runtime` | INTEGER | Minutes (movies only) |
| `vote_average` | REAL | TMDB score (0–10) |
| `imdb_id` | TEXT | e.g. `"tt1375666"` |
| `certification` | TEXT | Age rating, e.g. `"PG-13"` (US cert) |
| `poster_path` | TEXT | TMDB poster path (no base URL) |
| `backdrop_path` | TEXT | TMDB backdrop path |
| `status` | TEXT | e.g. `"Released"`, `"In Production"` |
| `original_language` | TEXT | ISO 639-1 |
| `popularity` | REAL | TMDB popularity score |
| `number_of_seasons` | INTEGER | TV only |
| `number_of_episodes` | INTEGER | TV only |
| `first_air_date` | TEXT | TV only (ISO date string) |
| `last_air_date` | TEXT | TV only |
| `in_production` | INTEGER | TV only (0 or 1) |
| `networks` | TEXT | TV only; JSON: `[{id, name, logo_path}]` |
| `seasons` | TEXT | TV only; JSON: `[{season_number, episode_count, air_date, name}]` |
| `synced_at` | INTEGER | Unix ms timestamp of last TMDB fetch |

**Primary key:** `(tmdb_id, media_type)`

No foreign keys to `asset_folders` — this is a global lookup table.

---

### `poster_matches` table — Per-poster links

Links each filesystem poster directory (`folder_id + title`) to its matched global media item. The `title` column stores the raw filesystem directory name (e.g., `"Dune (2021)"`); it serves as both the DB primary key component and the display label — it is identical to the value shown in the poster grid.

| Column | Type | Notes |
|---|---|---|
| `folder_id` | TEXT | References `asset_folders.id` |
| `title` | TEXT | Directory name, e.g. `"Dune (2021)"` |
| `tmdb_id` | INTEGER | References `media_items.tmdb_id` |
| `media_type` | TEXT | References `media_items.media_type` |
| `matched_at` | INTEGER | Unix ms timestamp |

**Primary key:** `(folder_id, title)`

On folder deletion, cascade-delete all rows with that `folder_id`.

---

## 3. TMDB API Usage

Two TMDB endpoints are used per matching flow:

### 3a. Search
- `GET /3/search/movie?query=<title>&year=<year>&api_key=<key>` — movie search
- `GET /3/search/tv?query=<title>&first_air_date_year=<year>&api_key=<key>` — TV search

Returns a `results` array with id, title, overview, release_date, poster_path, vote_average.

### 3b. Details fetch (on match confirmation)
- `GET /3/movie/{id}?append_to_response=release_dates,external_ids&api_key=<key>`
  - `release_dates` → extracts US certification (MPAA rating)
  - `external_ids` → extracts `imdb_id`
- `GET /3/tv/{id}?append_to_response=content_ratings,external_ids&api_key=<key>`
  - `content_ratings` → extracts US TV rating (TV-MA, TV-14, etc.)
  - `external_ids` → extracts `imdb_id`

### 3c. IMDB ID resolution
- `GET /3/find/{imdb_id}?external_source=imdb_id&api_key=<key>`
  - Returns `movie_results[]` or `tv_results[]` depending on the `type` context
  - The first match from the appropriate results array is used
  - If no match found, returns a 400 to the frontend ("IMDB ID not found on TMDB")

The TMDB API key is read from the `settings` table (`tmdbApiKey`). If no key is configured, the match endpoints return a 422 with a clear error.

---

## 4. API Endpoints

### `GET /api/tmdb/find`

Resolves an IMDB ID to a TMDB record. Does not write to the database.

**Query params:** `imdb_id` (required, e.g. `tt0468569`), `type` (`movie` | `tv`, required)  
**Returns:** Single object `{ tmdbId, mediaType, title, year, posterPath, voteAverage }` — the first matching result from TMDB's `/find` endpoint.  
**Errors:** 400 if `imdb_id` or `type` is missing; 400 with `"IMDB ID not found on TMDB"` if the `/find` response returns no results; 422 if no TMDB API key configured; 502 if TMDB returns an error.

---

### `GET /api/tmdb/search`

Proxies a TMDB search query. Does not write to the database.

**Query params:** `q` (required), `type` (`movie` | `tv`, required), `year` (optional integer) — the frontend derives `type` from the current asset folder's `type` field (set when the folder was registered) and passes it directly, so search results are always scoped to the correct media type. The `year` param is passed separately when parsed from the directory name; the service layer sends it to TMDB as `year` (movies) or `first_air_date_year` (TV) to narrow results.  
**Returns:** First TMDB results page (up to 20 results) as an array of `{ tmdbId, mediaType, title, originalTitle, year, overview, posterPath, voteAverage }`. The `posterPath` is the raw TMDB path (no base URL); the frontend prepends `https://image.tmdb.org/t/p/w92` for thumbnails.  
**Errors:** 400 if `q` or `type` is missing or `type` is not `movie`/`tv`; 422 if no TMDB API key configured; 502 if TMDB returns an error.

---

### `GET /api/asset-folders/[id]/matches`

Returns all matched poster titles for a given folder, keyed by directory title. Used by the poster grid to display match status.

**Returns:** `Record<string, { tmdbId, mediaType, title, year, genres: { id: number, name: string }[], certification, voteAverage, posterPath }>`  
All JSON-encoded fields (e.g., `genres`) are parsed into their native types before the response is serialised. An empty record `{}` is returned if the folder exists but has no matches. Returns 404 if the folder `id` is not found.

---

### `POST /api/asset-folders/[id]/matches`

Manually links a poster directory to a TMDB result. Performs a detail fetch and upserts the media record.

**Body:**
```json
{
  "title": "Dune (2021)",
  "tmdbId": 438631,
  "mediaType": "movie"
}
```

**Logic:**
1. Validate folder exists
2. Validate `mediaType` matches the folder's `type`; return 400 if they differ
3. Fetch full TMDB details (with `append_to_response`); if TMDB returns 404 for the given `tmdbId`, return 400 with message `"TMDB ID not found"`
4. Execute in a SQLite transaction:
   - `INSERT OR REPLACE` into `media_items`
   - `INSERT OR REPLACE` into `poster_matches`
5. Return the created/updated match — same shape as the values in `GET /api/asset-folders/[id]/matches`: `{ tmdbId, mediaType, title, year, genres, certification, voteAverage, posterPath }`, with `genres` parsed from JSON into an array before responding

**Errors:** 400 if body is missing required fields (`title`, `tmdbId`, `mediaType`) or `mediaType` doesn't match the folder type or TMDB ID is not found; 404 folder not found; 422 no API key configured; 502 TMDB error.

---

### `DELETE /api/asset-folders/[id]/matches`

Removes the match for a poster directory (does not delete the global `media_items` row). The poster title is passed as a **query parameter** (`?title=<encoded>`) rather than a path segment to avoid Next.js App Router normalising encoded slashes (`%2F`) before route matching, which would break titles containing `/`.

**Query params:** `title` (required, URL-encoded)
**Returns:** 204 No Content on success; 400 if `title` query param is missing; 404 if no match exists for the given folder + title.

---

## 5. TMDB Service Layer

A new server-side module `lib/tmdb.ts` encapsulates all TMDB HTTP calls:

```
lib/tmdb.ts
  searchMovies(query, year?, apiKey) → TmdbSearchResult[]
  searchTv(query, year?, apiKey) → TmdbSearchResult[]
  findByImdbId(imdbId, mediaType, apiKey) → TmdbSearchResult  // uses /3/find endpoint
  getMovieDetails(tmdbId, apiKey) → TmdbMovieDetails
  getTvDetails(tmdbId, apiKey) → TmdbTvDetails
```

- Functions throw two typed error classes:
  - `TmdbConfigError` — thrown when `apiKey` is missing/empty (maps to HTTP 422)
  - `TmdbUpstreamError` — thrown when TMDB returns a non-2xx response (maps to HTTP 502)
- Route handlers catch these specific types and return the appropriate status code; all other errors propagate as 500
- No caching at this layer — each call is a fresh HTTP fetch
- Extracts US certification from `release_dates`/`content_ratings` responses

---

## 6. Frontend

### 6a. Poster card update

Each card in the poster grid gets a small match indicator in the metadata strip below the poster image, **only if `parseDirectoryTitle` returns a strategy other than `'none'`**. Cards whose directory name has no year and no embedded ID show no indicator at all — they are silently ineligible for matching.

For eligible cards: a **link icon** (matched, filled) or a **link-off icon** (unmatched, muted). Clicking this icon opens the match dialog for that card. The icon is always visible (not hover-only).

### 6b. Match dialog

A modal triggered per poster card. The opening behaviour depends on the `parseDirectoryTitle` strategy:

**Strategy `tmdb-id` or `imdb-id` — Auto-confirm flow (no search list):**
1. Dialog opens in a loading state while it auto-fetches TMDB details:
   - `tmdb-id`: calls `GET /api/asset-folders/[id]/matches` details are fetched via `POST` confirmation path (see notes below)
   - `imdb-id`: calls `GET /api/tmdb/find?imdb_id=<id>&type=<folder-type>` to resolve the TMDB record first
2. Once fetched, the dialog shows a preview card: TMDB poster thumbnail, title, year, certification, and vote average.
3. A **"Confirm match"** button calls `POST /api/asset-folders/[id]/matches` and closes on success. A **"Search instead"** button drops into the search flow (strategy `search`) so the user can override.
4. On failure (TMDB ID not found, API error), show a toast and fall back to the search flow.

**Strategy `search` — Search flow:**
1. Dialog opens with a search input pre-populated with the **parsed title only**. For `"Dune (2021)"`, the input shows `"Dune"` and year `2021` is passed as the `year` param on the initial auto-fired search.
2. Results appear as a scrollable list (up to 20) showing TMDB poster thumbnail, title, year, and vote average.
3. User can edit the search input; results update on a **250 ms debounce**. When the user edits the query, `year` is no longer passed. Zero results shows: "No results found — try adjusting your search".
4. Clicking a result calls `POST /api/asset-folders/[id]/matches`. On success the dialog closes; on failure a toast is shown and the dialog stays open.

**Matched state (existing match) — applies regardless of strategy:**
1. Dialog opens showing the current match: TMDB poster thumbnail, title, year, and certification.
2. A **"Change match"** button expands the search flow (same as strategy `search`) so the user can re-match. Selecting a new result replaces the existing match via `INSERT OR REPLACE` — the old match is silently overwritten.
3. A **"Remove match"** button calls `DELETE /api/asset-folders/[id]/matches?title=<encoded>` and closes on success.

The TMDB poster thumbnail is rendered using `https://image.tmdb.org/t/p/w92` prefixed to `poster_path`. If `poster_path` is null, a placeholder is shown.

### 6c. Data fetching

- `useQuery` fetches `GET /api/asset-folders/[id]/matches` on page load (one request per folder browsed)
- `useMutation` calls `POST` for matching; a separate `useMutation` calls `DELETE` for unmatching
- After a successful match or unmatch mutation, invalidate the matches query to refresh card states

---

## 7. Folder Deletion Cascade

When an asset folder is deleted (`DELETE /api/asset-folders/[id]`), all `poster_matches` rows for that folder are deleted. The `media_items` rows are **not** deleted (they may still be referenced by other folders).

SQLite does not enforce foreign key constraints unless explicitly enabled. `lib/db.ts` must add `sqlite.pragma("foreign_keys = ON")` so that the `ON DELETE CASCADE` constraint on `poster_matches.folder_id` takes effect. The existing schema (`asset_folders`, `settings`) has no declared foreign key relationships, so enabling this pragma does not affect existing behaviour. The existing `DELETE /api/asset-folders/[id]` route performs no manual cascade cleanup, so none needs to be added or removed.

Orphan `media_items` rows (no remaining poster_matches references) are acceptable — they represent metadata that can be reused if the same movie appears in a future folder.

---

## 8. Database Migration

Two new Drizzle migrations are required:

1. Add `media_items` table with all columns listed in Section 2
2. Add `poster_matches` table with all columns listed in Section 2, with a **foreign key constraint** on `folder_id` referencing `asset_folders.id` (`ON DELETE CASCADE`)

Migration files are generated by running `npx drizzle-kit generate` after updating `lib/schema.ts`.

---

## 9. Title Parsing

Directory names may include extra tokens after the year: `<Title> (<Year>) [tmdb-<id>|imdb-<id>] [extra stuff]`. A utility function `parseDirectoryTitle(name) → ParsedTitle` in `lib/utils.ts` applies the following priority logic:

| Priority | Pattern matched | Result |
|---|---|---|
| 1 | `tmdb-<integer>` anywhere in name | `{ strategy: 'tmdb-id', tmdbId: number }` |
| 2 | `imdb-tt<digits>` anywhere in name | `{ strategy: 'imdb-id', imdbId: string }` |
| 3 | `(<4-digit year>)` present | `{ strategy: 'search', title: string, year: number }` — title is text before the `(Year)`, trimmed |
| 4 | none of the above | `{ strategy: 'none' }` — matching is not possible |

All text after (and including) the first token matched in priorities 1–3 is discarded (i.e., extra trailing tokens beyond the year are ignored). The returned `title` in strategy 3 is the substring before `(<Year>)`, whitespace-trimmed.

Examples:
- `"Dune (2021)"` → `{ strategy: 'search', title: 'Dune', year: 2021 }`
- `"Oppenheimer (2023) tmdb-872585 extra stuff"` → `{ strategy: 'tmdb-id', tmdbId: 872585 }`
- `"The Dark Knight (2008) imdb-tt0468569"` → `{ strategy: 'imdb-id', imdbId: 'tt0468569' }`
- `"Misc Folder"` → `{ strategy: 'none' }`

---

## 10. Skills Reference

Maps each implementation area to the skills that must be loaded before writing that task's code.

| Implementation area | Spec section(s) | Skills to load |
|---|---|---|
| DB schema additions (`media_items`, `poster_matches`) | §2, §8 | `drizzle-orm` |
| Enable FK pragma in `lib/db.ts` | §7, §8 | `drizzle-orm` |
| TMDB service layer (`lib/tmdb.ts`) | §3, §5 | `nextjs-app-router-fundamentals` |
| `GET /api/tmdb/find` route | §3c, §4 | `nextjs-app-router-fundamentals` |
| `GET /api/tmdb/search` route | §3a, §4 | `nextjs-app-router-fundamentals` |
| `GET /api/asset-folders/[id]/matches` route | §4 | `nextjs-app-router-fundamentals`, `drizzle-orm` |
| `POST /api/asset-folders/[id]/matches` route | §4 | `nextjs-app-router-fundamentals`, `drizzle-orm` |
| `DELETE /api/asset-folders/[id]/matches` route | §4 | `nextjs-app-router-fundamentals`, `drizzle-orm` |
| `parseDirectoryTitle` utility in `lib/utils.ts` | §9 | none |
| Poster card match indicator | §6a | `shadcn` |
| Match dialog component | §6b | `shadcn` |
| Data fetching hooks (queries + mutations) | §6c | `tanstack-query` |

---

## 11. Out of Scope

- Auto-matching based on directory name
- "Fix match" UI (covered by the existing match/unmatch flow for now)
- Fetching IMDB scores (only IMDB ID is stored; score lookup deferred)
- Batch-matching an entire folder at once
- Displaying metadata on the poster card beyond a basic matched/unmatched indicator
- Template/overlay generation using the stored metadata
