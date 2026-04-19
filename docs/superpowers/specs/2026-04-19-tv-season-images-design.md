# TV Season Images in Poster Editor

**Date:** 2026-04-19

## Summary

When the poster editor opens for a TV show, it should fetch and display:
1. The show's own TMDB images (posters, backdrops, logos) — sorted by `voteAverage` desc
2. Followed by the merged posters from all seasons (0 through N) — sorted by `voteAverage` desc

This mirrors the collection member images feature. The same architectural pattern is used: a dedicated server-side aggregation endpoint, a separate React Query query in the dialog, and the `tmdb-images` query narrowed to movies only.

---

## Changes

### 1. New route `GET /api/tmdb/tv-images`

**File:** `app/api/tmdb/tv-images/route.ts`

**Query params:** `tmdbId` (required integer), `allLogoLangs` (bool string, optional)

**Logic:**
1. Parse and validate `tmdbId` — return 400 if missing or not a valid integer.
2. Query `mediaItems` where `tmdbId = tmdbId AND mediaType = 'tv'` to get the `seasons` JSON field. Parse into `{ season_number: number; name: string }[]`. If no `mediaItems` row exists or `seasons` is null, the season numbers list is empty (not an error — season fetches are simply skipped).
3. Fire all TMDB image fetches in parallel via `Promise.all`:
   - Show: `GET /3/tv/{tmdbId}/images?include_image_language=en,null` (or without lang filter if `allLogoLangs=true`)
   - Each season: `GET /3/tv/{tmdbId}/season/{season_number}/images` for every season number in the parsed list (including season 0)
   - Failed individual season fetches are silently skipped (logged at debug level with `{ msg: "tv_season_images_fetch_failed", tmdbId, seasonNumber, err }`)
4. Build response (same `TmdbImagesResponse` shape as `/api/tmdb/images`):
   - `posters`: show-level posters sorted desc + all season posters merged sorted desc
   - `backdrops`: show-level backdrops sorted desc (season endpoint returns no backdrops)
   - `logos`: show-level logos sorted desc (season endpoint returns no logos)
5. Return `TmdbImagesResponse`.

**Auth:** TMDB API key from settings — returns 503 if not configured.

**Note on season images endpoint:** TMDB's `/3/tv/{id}/season/{n}/images` returns only `posters` (no backdrops, no logos). So season images contribute to `posters` only.

---

### 2. Dialog — narrow `tmdb-images`, add `tv-images` query

**File:** `components/poster-editor-dialog.tsx`

Two changes to the existing query logic:

**Narrow the `tmdb-images` query:**
```ts
// Before
enabled: open && tmdbId !== null && mediaType !== null

// After
enabled: open && info?.match?.mediaType === "movie"
```
This prevents the existing query from firing for TV shows (previously it fired for all matched items). Movies are the only case that still use the `tmdb-images` route.

**Add a new `tv-images` query:**
```ts
const { data: tvImages, isLoading: tvImagesLoading } = useQuery<TmdbImagesResponse>({
  queryKey: ["tv-images", info?.match?.tmdbId, allLanguagesLogos],
  queryFn: async () => {
    const params = new URLSearchParams({ tmdbId: String(info!.match!.tmdbId) })
    if (allLanguagesLogos) params.set("allLogoLangs", "true")
    const res = await fetch(`/api/tmdb/tv-images?${params.toString()}`)
    if (!res.ok) throw new Error(`${res.status}`)
    return res.json() as Promise<TmdbImagesResponse>
  },
  enabled: open && info?.match?.mediaType === "tv",
  staleTime: 30 * 60 * 1000,
})
```

The existing `images` and `imagesLoading` variables used downstream must be unified: where the dialog currently reads `images` and `imagesLoading`, these should be replaced with:
```ts
const images = info?.match?.mediaType === "tv" ? tvImages : rawImages
const imagesLoading = info?.match?.mediaType === "tv" ? tvImagesLoading : rawImagesLoading
```
(where `rawImages` / `rawImagesLoading` are the renamed returns from the `tmdb-images` query)

The `collection-images` query (from the collection feature spec) remains unchanged; it gates on `info?.collection` and is not affected by the TV changes.

---

## What does NOT change

- `TmdbImagesResponse` type shape
- `allLanguagesLogos` toggle behaviour
- `PosterInfoResponse` type (no new fields needed — `match.tmdbId` already carries the TV show's TMDB id)
- Info route (no changes needed)
- All other dialog state and logic
- Sort logic in `/api/tmdb/images` (already addressed in the collection spec)
