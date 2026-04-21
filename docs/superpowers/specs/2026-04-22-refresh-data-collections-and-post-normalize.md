# Spec: Refresh Data for Collections + Post-Normalize Refresh

**Date:** 2026-04-22

---

## Problem

1. **"Refresh Data" does nothing for collection posters.** `refreshCardData` only handles `posterMatches` rows. Collection posters have `plexCollections` rows — no TMDB metadata is re-fetched, no members are updated, only the thumb cache is busted (and only since the last cache-bust fix).

2. **After normalization, canonical titles are stale until manually refreshed.** When `normalizeFolders` renames or merges a directory, the thumb cache is now busted (recent fix), but `seasonPosterStates` and `mediaItems` are not updated for the affected canonical title.

---

## Scope

Two changes:

### 1. `refreshCardData` — collection branch (`lib/media-refresh.ts`)

Add a collection-aware branch to the existing `refreshCardData` function. The function already handles `posterMatches` (movie/TV). The new branch checks for a `plexCollections` row first and, if found, takes the collection path instead.

**Collection path logic:**

1. **Always:** bust thumb cache via `thumbCachePath(folderId, decodedTitle)`.

2. **If `plexRatingKey` is set and Plex is configured:**
   - Call `fetchPlexCollectionMembers(plexUrl, plexToken, plexRatingKey)`.
   - Atomically delete existing `collectionMembers` rows and re-insert the fresh list (same pattern as the collection match route).

3. **If `tmdbId` is set and TMDB is configured:**
   - Call new `getCollectionDetails(tmdbId, apiKey)` → `/3/collection/{id}` → returns `{ tmdbPosterPath: string | null }`.
   - Update `plexCollections.tmdbPosterPath`.

4. **If `tmdbId` is null and `plexRatingKey` is set and TMDB is configured:**
   - Call `findBestCollectionMatch(title, apiKey)`.
   - If a match is found, update both `plexCollections.tmdbId` and `plexCollections.tmdbPosterPath`.

5. **Log** `collection_refreshed` at `info` level with `folderId`, `title`, `hadPlexKey`, `hadTmdbId`.

6. **Return** — do not fall through to the movie/TV path.

**Existing movie/TV path** is unchanged. The collection branch is entirely additive.

**New function in `lib/tmdb.ts`:**

```ts
export async function getCollectionDetails(
  tmdbId: number,
  apiKey: string
): Promise<{ tmdbPosterPath: string | null }>
```

- Hits `/3/collection/{id}` using `tmdbFetch` with `TTL_LONG`.
- Returns `{ tmdbPosterPath: data.poster_path ?? null }`.
- Throws `TmdbUpstreamError` on non-OK response (same as `getMovieDetails`/`getTvDetails`).

**Error handling:**
- If Plex is not configured and `plexRatingKey` is set: skip the Plex step silently (no error — same as if key is absent).
- If TMDB is not configured: skip TMDB steps silently.
- Network errors from Plex/TMDB propagate and are caught by the route handler (→ 502).

**Route handler** (`app/api/asset-folders/[id]/posters/[title]/refresh/route.ts`): no changes needed — `TmdbUpstreamError` is already handled.

---

### 2. Post-normalize refresh (`lib/normalize.ts`)

After each folder's merge and rename passes complete, call `refreshCardData` for every canonical title that was actually changed.

**Implementation:**

- At the top of the per-folder loop, initialise `const refreshTitles = new Set<string>()`.
- In the **merge pass**: when `merged++` fires, add `canonicalDirName` to `refreshTitles`.
- In the **rename pass**: when `renamed++` fires, add `canonicalDirName` to `refreshTitles`.
- Collections are **excluded** — their thumb is already busted at merge time, and `refreshCardData` for a collection requires Plex/TMDB calls that aren't appropriate inside a normalize run.
- After `refreshFolderStats(folder.id)`, iterate `refreshTitles` and call `await refreshCardData(folder.id, title)` for each, wrapped in try/catch — log `normalize_refresh_failed` at warn level on error, continue.

**Signal check:** Before each `refreshCardData` call, check `signal?.aborted` and break if true.

---

## Files Changed

| File | Change |
|------|--------|
| `lib/tmdb.ts` | Add `getCollectionDetails(tmdbId, apiKey)` |
| `lib/media-refresh.ts` | Add collection branch to `refreshCardData` |
| `lib/normalize.ts` | Collect `refreshTitles` per folder; call `refreshCardData` after passes |

No changes to routes, components, schema, or tests outside of these files.

---

## Testing

- `lib/tmdb.test.ts` (or equivalent): add a test for `getCollectionDetails`.
- `lib/__tests__/normalize.test.ts`: add tests for the post-normalize refresh — verify `refreshCardData` is called with the correct `(folderId, canonicalTitle)` pairs after merge and rename, and not called for collection merges.
- `lib/media-refresh.ts`: manual integration test (dev container) — click "Refresh Data" on a collection poster, verify `collection_refreshed` log appears and `collectionMembers` rows are updated.

---

## Logging

All new log entries follow the existing pattern: `msg` key, structured fields, no interpolated strings.

| msg | level | when |
|-----|-------|------|
| `collection_refreshed` | `info` | Collection refresh completed successfully |
| `collection_refresh_plex_skipped` | `debug` | Plex step skipped (not configured or no ratingKey) |
| `collection_refresh_tmdb_skipped` | `debug` | TMDB step skipped (not configured or no tmdbId) |
| `normalize_refresh_failed` | `warn` | `refreshCardData` threw during post-normalize refresh |
