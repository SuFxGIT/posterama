# Collection Match Dialog — Design Spec

**Date:** 2026-03-18
**Status:** Approved

---

## Problem

The Plex Collection Sync task automatically enriches collection folders with Plex and TMDB metadata. When it fails to match a collection (e.g. custom Plex collections with no TMDB metadata, or inferred no-year directories not yet in Plex), there is no manual fallback. Users need a way to link a collection folder to a Plex collection, a TMDB collection, or both independently.

---

## Scope

- Manual match dialog for collection-type poster items (`isCollection === true`)
- Supports linking to **Plex** (live search) and **TMDB** (live search) independently
- Fetches and stores Plex collection members immediately on save if Plex link is set
- No schema changes required

---

## UI

### Trigger

In `PosterCard`, the dropdown menu shows:
- **"Match Collection"** when `isCollection && !isMatched`
- **"Fix Match"** when `isCollection && isMatched`
- Existing "Match" / "Fix Match" for movies/TV remains gated to `!isCollection`

### Dialog (`CollectionMatchDialog`)

A new standalone component at `components/collection-match-dialog.tsx`. Two independent sections:

**Plex section**
- Search input (debounced — use the same inline `useEffect` + `setTimeout`/`clearTimeout` pattern as `MatchDialog`, not a hook or library)
- Results list: title + summary
- If a Plex collection is currently linked: shown as a chip/row with a "Remove" button
- Selecting a result replaces the pending Plex selection; the selection persists if the search query changes

**TMDB section**
- Search input (debounced — same inline pattern)
- Results list: poster thumbnail + collection name
- If a TMDB collection is currently linked: shown as a chip/row with a "Remove" button
- Selecting a result replaces the pending TMDB selection; the selection persists if the search query changes

**Footer**
- Cancel + Save buttons
- Save commits both matches in a single API call
- Returns `204 No Content` — dialog closes on success and invalidates `["posters", folderId]`. The dialog does not consume a response body (intentional divergence from `MatchDialog`'s 200 + JSON pattern, since no response data is needed to update local state)

---

## API

### `GET /api/asset-folders/[id]/plex-collections/search?q=...`

- Reads `folder.plexLibraryKeys` from DB
- Calls `fetchPlexCollections` for each library key (reuses existing lib function, no search param — function fetches all and route filters server-side)
- Filters results server-side by query string (case-insensitive title match)
- Returns `{ ratingKey: string; title: string; summary: string }[]`
- Returns `[]` if Plex is not configured or no library keys set
- Note: `fetchPlexCollections` fetches all collections per library key on every search call. For large Plex libraries this may be slow; acceptable for the initial implementation.

### `GET /api/tmdb/collections/search?q=...`

- Calls `searchCollections(q)` from `lib/tmdb.ts`
- Returns `{ tmdbId: number; title: string; posterPath: string | null }[]` — matches the shape of `TmdbCollectionSearchResult` from `lib/tmdb.ts`
- Follows the same error-handling pattern as `app/api/tmdb/search/route.ts`: catches `TmdbConfigError` → 422, `TmdbUpstreamError` → 502, falls through to 500

### `POST /api/asset-folders/[id]/collections/match`

Request body validated with a named Zod schema `matchCollectionSchema` added to `lib/validators.ts` (consistent with `matchPosterSchema` used by the existing match route):
```ts
{
  dirTitle: string          // raw directory name (unsanitized)
  plexRatingKey: string | null
  tmdbId: number | null
  tmdbPosterPath: string | null
}
```

Server behaviour:
1. Parse body with `matchCollectionSchema.safeParse` — return 400 on failure
2. Sanitize `dirTitle` using `sanitizeDirName` (exported from `lib/plex-collection-sync.ts`)
3. Upsert `plexCollections` row for `(folderId, sanitizedTitle)` — sets `plex_rating_key`, `tmdb_id`, `tmdb_poster_path`; updates `matched_at`
4. If `plexRatingKey` is provided: fetch members via `fetchPlexCollectionMembers(ratingKey)`, replace `collection_members` rows in a DB transaction (delete existing, insert new)
5. If `plexRatingKey` is null: delete all `collection_members` for the collection row (no-op if none exist)
6. Returns `204 No Content` on success

---

## Data Layer

No schema or migration changes needed. All required columns already exist:

| Column | Purpose |
|---|---|
| `plex_collections.plex_rating_key` | Plex collection identity |
| `plex_collections.tmdb_id` | TMDB collection identity |
| `plex_collections.tmdb_poster_path` | TMDB poster path |
| `plex_collections.matched_at` | Timestamp of last match (updated on save) |
| `collection_members.member_title` | Sanitized member directory names |

### `sanitizeDirName` export

Currently private in `lib/plex-collection-sync.ts`. Must be exported so the save route uses the same sanitization as the sync task, ensuring DB lookups are consistent.

---

## Dialog Pre-population

Pre-population follows the same pattern as `MatchDialog`: the parent (`poster-grid.tsx`) loads all collection match data for the folder in a single bulk query `["collectionMatches", folderId]` (mirroring `["matches", folderId]`), passes the current match as a prop to `CollectionMatchDialog`.

A new route `GET /api/asset-folders/[id]/collections` returns all `plexCollections` rows for the folder as `Record<string, { plexRatingKey, plexTitle, tmdbId, tmdbPosterPath }>` keyed by `title`. `poster-grid.tsx` loads this alongside the existing matches query. The dialog receives `currentMatch: { plexRatingKey, plexTitle, tmdbId, tmdbPosterPath } | null` as a prop — no on-mount fetch needed.

---

## State (`poster-grid.tsx`)

Add `collectionMatchTitle` state alongside the existing `matchDialogTitle`:

```ts
const [collectionMatchTitle, setCollectionMatchTitle] = React.useState<string | null>(null)
```

Add `["collectionMatches", folderId]` query (bulk fetch of all collection match data for the folder). Pass `onCollectionMatchClick` to `PosterCard`. Render `<CollectionMatchDialog>` when `collectionMatchTitle !== null`, passing `currentMatch` from the bulk query result — same pattern as `<MatchDialog currentMatch={matches[matchDialogTitle] ?? null} />`.

---

## File Inventory

| File | Change |
|---|---|
| `lib/plex-collection-sync.ts` | Export `sanitizeDirName` |
| `lib/validators.ts` | Add `matchCollectionSchema` |
| `app/api/asset-folders/[id]/collections/route.ts` | New (GET — bulk pre-populate) |
| `app/api/asset-folders/[id]/plex-collections/search/route.ts` | New |
| `app/api/tmdb/collections/search/route.ts` | New |
| `app/api/asset-folders/[id]/collections/match/route.ts` | New |
| `components/collection-match-dialog.tsx` | New |
| `components/poster-card.tsx` | Add collection match trigger to dropdown |
| `components/poster-grid.tsx` | Add `collectionMatchTitle` state + `collectionMatches` query + render dialog |

---

## Out of Scope

- Displaying matched TMDB collection details (poster, overview) on the grid card — future work
- Bulk matching multiple collections at once
- Searching Plex by anything other than title
