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
- Search input (debounced)
- Results list: title + summary
- If a Plex collection is currently linked: shown as a chip/row with a "Remove" button
- Selecting a result replaces the pending Plex selection

**TMDB section**
- Search input (debounced)
- Results list: poster thumbnail + collection name
- If a TMDB collection is currently linked: shown as a chip/row with a "Remove" button
- Selecting a result replaces the pending TMDB selection

**Footer**
- Cancel + Save buttons
- Save commits both matches in a single API call
- On success: close dialog, invalidate `["posters", folderId]`

---

## API

### `GET /api/asset-folders/[id]/plex-collections/search?q=...`

- Reads `folder.plexLibraryKeys` from DB
- Calls `fetchPlexCollections` for each library key (reuses existing lib function)
- Filters results server-side by query string (case-insensitive title match)
- Returns `{ ratingKey: string; title: string; summary: string }[]`
- Returns `[]` if Plex is not configured or no library keys set

### `GET /api/tmdb/collections/search?q=...`

- Calls `searchCollections(q)` from `lib/tmdb.ts`
- Returns `{ id: number; name: string; posterPath: string | null }[]`
- Returns `[]` if TMDB API key not configured

### `POST /api/asset-folders/[id]/collections/match`

Request body:
```ts
{
  dirTitle: string          // raw directory name (unsanitized)
  plexRatingKey: string | null
  tmdbId: number | null
  tmdbPosterPath: string | null
}
```

Server behaviour:
1. Sanitize `dirTitle` using `sanitizeDirName` (exported from `lib/plex-collection-sync.ts`)
2. Upsert `plexCollections` row for `(folderId, sanitizedTitle)` — sets `plex_rating_key`, `tmdb_id`, `tmdb_poster_path`; updates `matched_at`
3. If `plexRatingKey` is provided: fetch members via `fetchPlexCollectionMembers(ratingKey)`, replace `collection_members` rows in a DB transaction (delete existing, insert new)
4. If `plexRatingKey` is null: delete all `collection_members` for the collection row
5. Returns `204 No Content` on success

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

When the dialog opens for "Fix Match" (collection already linked), it must show the current Plex and TMDB values. The dialog fetches existing data on mount via `GET /api/asset-folders/[id]/collections/current?dirTitle=...`, which reads the `plexCollections` row for `(folderId, sanitizeDirName(dirTitle))` and returns `{ plexRatingKey, plexTitle, tmdbId, tmdbPosterPath } | null`. This drives the initial "currently linked" chips for both sections.

---

## State (`poster-grid.tsx`)

Add `collectionMatchTitle` state alongside the existing `matchDialogTitle`:

```ts
const [collectionMatchTitle, setCollectionMatchTitle] = React.useState<string | null>(null)
```

Pass `onCollectionMatchClick` to `PosterCard`. Render `<CollectionMatchDialog>` when `collectionMatchTitle !== null`, similar to the existing `<MatchDialog>` pattern.

---

## File Inventory

| File | Change |
|---|---|
| `lib/plex-collection-sync.ts` | Export `sanitizeDirName` |
| `app/api/asset-folders/[id]/plex-collections/search/route.ts` | New |
| `app/api/tmdb/collections/search/route.ts` | New |
| `app/api/asset-folders/[id]/collections/current/route.ts` | New (GET — pre-populate dialog) |
| `app/api/asset-folders/[id]/collections/match/route.ts` | New |
| `components/collection-match-dialog.tsx` | New |
| `components/poster-card.tsx` | Add collection match trigger to dropdown |
| `components/poster-grid.tsx` | Add `collectionMatchTitle` state + render dialog |

---

## Out of Scope

- Displaying matched TMDB collection details (poster, overview) on the grid card — future work
- Bulk matching multiple collections at once
- Searching Plex by anything other than title
