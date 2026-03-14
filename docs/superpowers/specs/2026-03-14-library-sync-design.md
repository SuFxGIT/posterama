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

The TMDB API key is read from the `settings` table (`tmdbApiKey`). If no key is configured, the match endpoints return a 422 with a clear error.

---

## 4. API Endpoints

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

Each card in the poster grid gains a small match indicator in the metadata strip below the poster image: a **link icon** (matched, filled) or a **link-off icon** (unmatched, muted). Clicking this icon opens the match dialog for that card. The icon always visible (not hover-only), keeping the affordance accessible without requiring hover discovery.

### 6b. Match dialog

A modal triggered per poster card. The dialog has two visual states:

**Unmatched state (no existing match):**
1. Dialog opens with a search input pre-populated with the **parsed title only** (not the full directory name including year). For `"Dune (2021)"`, the input shows `"Dune"` and year `2021` is passed as the `year` param on the initial search. If the year parse fails, the full directory name is used as the query with no year param.
2. Search fires automatically on open using the pre-populated query. Results appear as a scrollable list (first TMDB page, up to 20 results) showing a small TMDB poster thumbnail, title, year, and vote average.
3. User can edit the search input; results update on a **250 ms debounce** after each keystroke (no explicit submit button). When the user edits the query, `year` is no longer passed (manual queries are not year-filtered). If the query returns 0 results, show an empty-state message ("No results found — try adjusting your search").
4. Clicking a result calls `POST /api/asset-folders/[id]/matches`. On success, the dialog closes and the card indicator updates. On failure, a toast notification is shown (`sonner` — already used in the project) and the dialog remains open.

**Matched state (existing match):**
1. Dialog opens showing the current match: TMDB poster thumbnail, title, year, and certification.
2. Below the current match, an **"Change match"** button expands the search interface (same as unmatched state) so the user can re-match to a different result. Selecting a new result replaces the existing match via `POST`'s `INSERT OR REPLACE` logic — the old match entry is silently overwritten.
3. An **"Remove match"** button calls `DELETE /api/asset-folders/[id]/matches?title=<encoded>` and closes the dialog on success.

The TMDB poster thumbnail in search results and matched state is rendered using the TMDB image base URL `https://image.tmdb.org/t/p/w92` prefixed to the stored `poster_path`. If `poster_path` is null, a placeholder is shown.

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

Directory names follow the convention `<Title> (<Year>)` (e.g., `"Dune (2021)"`). A utility function `parseDirectoryTitle(name) → { title, year }` in `lib/utils.ts` will extract the components to pre-populate the TMDB search query. If the pattern doesn't match (no year), the full directory name is used as the search query.

---

## 10. Out of Scope

- Auto-matching based on directory name
- "Fix match" UI (covered by the existing match/unmatch flow for now)
- Fetching IMDB scores (only IMDB ID is stored; score lookup deferred)
- Batch-matching an entire folder at once
- Displaying metadata on the poster card beyond a basic matched/unmatched indicator
- Template/overlay generation using the stored metadata
