# Collection Member Images in Poster Editor

**Date:** 2026-04-19

## Summary

When the poster editor opens for a Plex collection, it should fetch and display:
1. The collection's own TMDB images (posters, backdrops, logos) — sorted by `voteAverage` desc
2. Followed by the merged images of all collection members — sorted by `voteAverage` desc

Non-collection image calls (movie/tv) also get sorted by `voteAverage` desc.

---

## Changes

### 1. `/api/tmdb/images` route — sort fix

Sort `posters`, `backdrops`, and `logos` by `voteAverage` descending before returning. Applies to all `movie` and `tv` calls.

Remove `mediaType=collection` handling added in the previous fix — that path is superseded by the new dedicated endpoint. The route returns 400 for `mediaType=collection` to prevent misuse.

### 2. New route `GET /api/tmdb/collection-images`

**Query params:** `collectionId` (DB nanoid PK from `plexCollections`), `allLogoLangs` (bool, optional)

**Logic:**
1. Look up `plexCollections` by `collectionId` — 404 if not found. Extract `folderId` and `tmdbId`.
2. Look up all `collectionMembers` rows for that `collectionId` → list of `memberTitle` strings.
3. For each `memberTitle`, look up `posterMatches` (same `folderId`) to get `tmdbId` + `mediaType`. Unmatched members are silently skipped.
4. Fire all TMDB image fetches in parallel via `Promise.all`:
   - Collection itself: `GET /3/collection/{tmdbId}/images`
   - Each matched member: `GET /3/movie/{id}/images` or `GET /3/tv/{id}/images`
   - Per-member calls include `include_image_language=en,null` unless `allLogoLangs=true`
   - Failed individual member fetches are silently skipped (logged at debug level)
5. Build response:
   - `posters`: collection posters sorted desc + member posters sorted desc
   - `backdrops`: collection backdrops sorted desc + member backdrops sorted desc
   - `logos`: collection logos sorted desc + member logos sorted desc
6. Return `TmdbImagesResponse` (same shape as `/api/tmdb/images`)

**Auth:** TMDB API key from settings — returns 503 if not configured.

**Nullable tmdbId:** If `plexCollections.tmdbId` is null (collection not yet matched to TMDB), skip the collection-level fetch entirely and only fetch member images. This is not an error.

**No logos from collection endpoint:** TMDB's `/3/collection/{id}/images` returns `posters` and `backdrops` only — no `logos` array. Collection logos come solely from matched members' image responses.

### 3. Info route — expose collection `id`

Add the DB `id` field to the `collection` object in the response:
```
collection: { id: string; tmdbId: number } | null
```

### 4. Dialog — switch query for collections

When `info.collection` is present, replace the `tmdb-images` query with:
```
GET /api/tmdb/collection-images?collectionId=<id>&allLogoLangs=<bool>
```
Query key: `["collection-images", collectionId, allLanguagesLogos]`

`TmdbImagesResponse` type is unchanged — same `posters`/`backdrops`/`logos` shape.

The old `tmdb-images` query `enabled` condition must be tightened to `open && !!info?.match` (not just non-null tmdbId) so it does not fire for collections. The new `collection-images` query is enabled when `open && !!info?.collection`.

---

## What does NOT change

- `TmdbImagesResponse` type shape
- `allLanguagesLogos` toggle behaviour
- All other dialog state and logic
- The `mediaType` derivation logic added in the previous fix (still used for preview generation, not for images)
