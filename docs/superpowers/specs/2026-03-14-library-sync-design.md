# Library Sync — Design Spec

**Date:** 2026-03-14  
**Status:** Ready for Planning  
**Scope:** TMDB metadata enrichment for poster directories (no image generation)

---

## 1. Overview

Posterama's poster grid currently shows folder names and thumbnails but has no structured metadata (genres, ratings, age certification, etc.). This feature introduces a **Library Sync** system that allows users to manually match each movie/TV poster directory to a TMDB record, persisting rich metadata to the database for future use in conditional template rendering (e.g., genre-based overlay selection).

### Goals
- Store TMDB metadata for movies and TV shows in the database
- Auto-match poster directories to TMDB records via a user-triggered **Sync Now** action, using a Plex-first priority chain (see §5c)
- Allow users to manually match or correct individual matches via the match dialog
- De-duplicate: one global media record per TMDB title (shared across all asset folders)
- Lay the groundwork for future conditional poster generation (genre overlays, rating badges, etc.)

### Non-goals (explicitly deferred)
- Scheduled or background auto-sync (deferred; configurable in Settings → Library Sync when implemented)
- Image/poster generation from metadata
- Syncing metadata updates from TMDB (once matched, data is static until re-matched)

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

> **Implementation status:** `GET /api/tmdb/find`, `GET /api/tmdb/search`, `GET /api/asset-folders/[id]/matches` (GET/POST/DELETE) are **already implemented**. New work for this feature: `GET /api/tmdb/details`, `POST /api/asset-folders/[id]/sync`, and `POST /api/sync`.

### `GET /api/tmdb/details`

Fetches preview data for a known TMDB ID without writing to the database. Used by the match dialog auto-confirm flow to show a preview card before the user confirms.

**Query params:** `id` (required, integer — the TMDB numeric ID), `type` (`movie` | `tv`, required)  
**Returns:** Single object `{ tmdbId, mediaType, title, year, overview, posterPath, certification, voteAverage }` — sourced from the TMDB detail endpoint (§3b) with `append_to_response`.  
**Errors:** 400 if `id` or `type` is missing, `id` is not a positive integer, or `type` is not `movie`/`tv`; 400 with `"TMDB ID not found"` if TMDB returns 404; 422 if no TMDB API key configured; 502 if TMDB returns an error.

---

### `GET /api/tmdb/find`

Resolves an IMDB ID to a TMDB record. Does not write to the database.

**Query params:** `imdb_id` (required, e.g. `tt0468569`), `type` (`movie` | `tv`, required)  
**Returns:** Single object `{ tmdbId, mediaType, title, year, posterPath, voteAverage }` — the first matching result from TMDB's `/find` endpoint.  
**Errors:** 400 if `imdb_id` or `type` is missing or `type` is not `movie`/`tv`; 400 with `"IMDB ID not found on TMDB"` if the `/find` response returns no results; 422 if no TMDB API key configured; 502 if TMDB returns an error.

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

### `POST /api/asset-folders/[id]/sync`

Triggers the sync priority chain (see §5c) for all poster directories in the folder that do not yet have a match in `poster_matches`. Already-matched dirs are skipped unless `?force=true` is passed.

**Query params:** `force` (optional, `"true"`) — when present, re-syncs dirs that already have a match in `poster_matches`, overwriting existing matches. Force-re-synced dirs count towards `matched` in the response if a new match is found, or `skipped` if no match can be resolved.  
**Returns:** `{ matched: number, skipped: number, errors: { title: string, reason: string }[] }`  
**Errors:** 404 if folder not found; 422 if no TMDB API key configured.

---

### `POST /api/sync`

Triggers sync for **all** registered asset folders by calling the per-folder sync logic sequentially.

**Returns:** `{ total: number, matched: number, skipped: number, errors: { folderId: string, title: string, reason: string }[] }` — `total` is the count of asset folders processed; `matched` and `skipped` are summed across all folders.  
**Errors:** 422 if no TMDB API key configured.

---

## 5. TMDB Service Layer

The module `lib/tmdb.ts` **already exists and is fully implemented** — no changes are required to this file. It encapsulates all TMDB HTTP calls:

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

## 5b. Plex Service Layer

A new server-side module `lib/plex.ts` encapsulates all Plex HTTP calls related to TMDB matching. The existing `create-from-plex` route is refactored to use the shared pagination helper exported from this module.

```
lib/plex.ts
  fetchPagedItems(baseUrl, token, libraryKey, offset, pageSize)
    → Promise<{ items: Array<{ dirName: string, guids: string[] }>, total: number }>
  fetchPlexTmdbMap(baseUrl, token, libraryKeys): Promise<Record<string, number>>
```

- `fetchPagedItems` — fetches one page of `/library/sections/{key}/all?includeGuids=1`, returning items with their dir name (derived from `Media[0].Part[0].file` parent basename) and raw GUID strings.
- `fetchPlexTmdbMap` — paginates all items across all `libraryKeys`, builds `{ dirName → tmdbId }` by parsing the `tmdb://` entry from each item's `Guid` array. Items with no `tmdb://` GUID produce no entry.
- If `plexUrl`/`plexToken` are not configured, the function returns an empty map immediately without making any network calls.
- Network errors propagate to the caller; the sync operation handles them gracefully (see §5c).

---

## 5c. Sync Operation

When `POST /api/asset-folders/[id]/sync` runs, it calls `parseDirectoryTitle(dirName)` (see §9) for each unmatched poster directory to determine the matching strategy, then applies the following priority chain:

| Priority | Source | Condition | Method |
|---|---|---|---|
| 1 | Plex | Folder has `plexLibraryKeys` set AND Plex is configured in settings | Look up dir name in Plex GUID map → extract `tmdb://` integer ID |
| 2 | Parsed strategy `tmdb-id` | `parseDirectoryTitle` returned `{ strategy: 'tmdb-id', tmdbId }` | Use embedded TMDB ID directly |
| 3 | Parsed strategy `imdb-id` | `parseDirectoryTitle` returned `{ strategy: 'imdb-id', imdbId }` | Resolve via TMDB `/3/find` endpoint |
| 4 | Parsed strategy `search` | `parseDirectoryTitle` returned `{ strategy: 'search', title, year }` | TMDB title+year search — **auto-pick top result** (`results[0]`); if `results[]` is empty, treat as priority 5 (skip silently) |
| 5 | — | `parseDirectoryTitle` returned `{ strategy: 'none' }` AND not matched by Plex | Skip — dir stays unmatched |

On resolution at any priority level:
1. Fetch full TMDB details (§3b — `append_to_response`)
2. Execute in a SQLite transaction: `INSERT OR REPLACE` into `media_items`, then `INSERT OR REPLACE` into `poster_matches`

**Error handling:**
- If the Plex GUID map fetch fails (network error), log the error and fall through to folder-name strategies for all dirs in that folder — the sync continues rather than aborting.
- If any TMDB API call for a single dir fails (including the `/find` resolution step for `imdb-id` strategy dirs and the detail fetch for all strategies), record it in `errors[]` with a reason string and continue with the next dir.
- Already-matched dirs are skipped unless `?force=true` is passed.

Title+year top-result auto-pick uses `results[0]` from TMDB's search response. Users can correct wrong auto-matches via the Fix Match dialog (§6b).

`POST /api/sync` fetches all registered asset folders from the DB and calls the per-folder sync sequentially, accumulating counts and errors into an aggregate summary response.

---

## 6. Frontend

### 6a. Poster card update

Each card's `⋯` dropdown menu includes a **Match** or **Fix Match** item based on the following combined rule:

- **"Fix Match"** — shown when a `poster_matches` row **exists** for that card, **regardless of `parseDirectoryTitle` strategy**. This ensures dirs auto-matched by the Plex sync (which may have strategy `'none'` from the folder name alone) always have a UI path to correct or remove the match.
- **"Match"** — shown when strategy is **not** `'none'` AND no `poster_matches` row exists.
- **No item** — shown when strategy is `'none'` AND no `poster_matches` row exists (silently ineligible).

Clicking either item opens the match dialog. No indicator is shown in the metadata strip.

### 6b. Match dialog

A modal triggered per poster card. The opening behaviour depends on the `parseDirectoryTitle` strategy:

**Strategy `tmdb-id` — Auto-confirm flow (no search list):**
1. Dialog opens in a loading state while it calls `GET /api/tmdb/details?id=<tmdbId>&type=<folder-type>` to fetch preview data for the embedded TMDB ID.
2. Once fetched, the dialog shows a preview card: TMDB poster thumbnail, title, year, certification, and vote average.
3. A **"Confirm match"** button calls `POST /api/asset-folders/[id]/matches` and closes on success. A **"Search instead"** button drops into the search flow so the user can override.
4. On failure (TMDB ID not found, API error), show a toast and fall back to the search flow.

**Strategy `imdb-id` — Auto-confirm flow (no search list):**
1. Dialog opens in a loading state while it:
   - Calls `GET /api/tmdb/find?imdb_id=<id>&type=<folder-type>` to resolve the TMDB ID.
   - Then calls `GET /api/tmdb/details?id=<resolved-tmdbId>&type=<folder-type>` to fetch full preview data including certification.
2. Once fetched, the dialog shows a preview card: TMDB poster thumbnail, title, year, certification, and vote average.
3. A **"Confirm match"** button calls `POST /api/asset-folders/[id]/matches` and closes on success. A **"Search instead"** button drops into the search flow so the user can override.
4. On failure (IMDB ID not found on TMDB, API error), show a toast and fall back to the search flow.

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

### 6d. Settings → Library Sync card

The existing **Library Sync** card in `app/settings/page.tsx` (currently showing a "Coming soon" badge and a disabled "Configure Schedule" button) is updated:

- Remove the "Coming soon" `<Badge>`.
- Replace the disabled "Configure Schedule" button with a **"Sync Now"** button wired to `POST /api/sync` via `useMutation`.
- Button shows "Syncing…" and is disabled while in flight.
- On success: `toast.success("Synced X titles across Y folders")` using `matched` and `total` from the response.
- On error: `toast.error("Sync failed — check your TMDB API key")`.
- After success, invalidate all `["matches"]`-prefixed queries so open folder pages reflect the new match state.
- A line of muted helper text below the button reads: "Scheduled sync: coming soon."

---

## 7. Folder Deletion Cascade

When an asset folder is deleted (`DELETE /api/asset-folders/[id]`), all `poster_matches` rows for that folder are deleted. The `media_items` rows are **not** deleted (they may still be referenced by other folders).

`lib/db.ts` **already enables** `sqlite.pragma("foreign_keys = ON")`, so the `ON DELETE CASCADE` constraint on `poster_matches.folder_id` is already active. No change to `lib/db.ts` is required. The existing `DELETE /api/asset-folders/[id]` route performs no manual cascade cleanup, so none needs to be added or removed.

Orphan `media_items` rows (no remaining poster_matches references) are acceptable — they represent metadata that can be reused if the same movie appears in a future folder.

---

## 8. Database Migration

Both tables (`media_items` and `poster_matches`) are **already migrated** — `lib/schema.ts` contains their full Drizzle definitions and migration `0004_cynical_madame_masque.sql` applies them. The FK pragma is already active in `lib/db.ts` (see §7). **All database tasks for this feature are complete — no new migrations and no schema changes are required.**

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

> Items marked ✅ are already implemented. Items marked 🔲 are new work for this feature.

| Implementation area | Spec section(s) | Skills to load | Status |
|---|---|---|---|
| DB schema additions (`media_items`, `poster_matches`) | §2, §8 | `drizzle-orm` | ✅ done |
| Enable FK pragma in `lib/db.ts` | §7, §8 | `drizzle-orm` | ✅ done |
| TMDB service layer (`lib/tmdb.ts`) | §3, §5 | none | ✅ done |
| `GET /api/tmdb/find` route | §3c, §4 | none | ✅ done |
| `GET /api/tmdb/search` route | §3a, §4 | none | ✅ done |
| `GET /api/asset-folders/[id]/matches` route | §4 | none | ✅ done |
| `POST /api/asset-folders/[id]/matches` route | §4 | none | ✅ done |
| `DELETE /api/asset-folders/[id]/matches` route | §4 | none | ✅ done |
| `parseDirectoryTitle` utility in `lib/utils.ts` | §9 | none | ✅ done |
| Plex service layer (`lib/plex.ts`) | §5b | `nextjs-app-router-fundamentals`, `application-logging` | 🔲 new |
| Refactor `create-from-plex` route to use `lib/plex.ts` | §5b | `nextjs-app-router-fundamentals` | 🔲 new |
| `GET /api/tmdb/details` route | §4 | `nextjs-app-router-fundamentals` | 🔲 new |
| `POST /api/asset-folders/[id]/sync` route | §4, §5c | `nextjs-app-router-fundamentals`, `drizzle-orm`, `application-logging` | 🔲 new |
| `POST /api/sync` global route | §4, §5c | `nextjs-app-router-fundamentals`, `drizzle-orm`, `application-logging` | 🔲 new |
| Poster card dropdown (Match / Fix Match item) | §6a | `shadcn` | 🔲 new |
| Match dialog component | §6b | `shadcn` | 🔲 new |
| Data fetching hooks (queries + mutations) | §6c | `tanstack-query` | 🔲 new |
| Settings → Library Sync card (Sync Now button) | §6d | `shadcn`, `tanstack-query` | 🔲 new |

---

## 11. Out of Scope

- Scheduled or background auto-sync (deferred — placeholder shown in the Library Sync settings card)
- "Fix match" UI beyond the existing match/unmatch dialog flow
- Fetching IMDB scores (only IMDB ID is stored; score lookup deferred)
- Displaying metadata on the poster card beyond the Match / Fix Match dropdown item
- Template/overlay generation using the stored metadata
