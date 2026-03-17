# Plex Collection Sync — Design Spec

## Goal

Add automatic metadata matching for Plex collections: a new scheduled task syncs all Plex collections across registered asset folders, matches directories by exact title, and upserts collection + part matches via TMDB. The match dialog gains collection search when the current match is `mediaType: "collection"`.

---

## Current Behaviour

```
posterMatches.mediaType   → enum ["movie", "tv"]
mediaItems.mediaType      → enum ["movie", "tv"]
upsertMediaAndMatch       → accepts TmdbMovieDetails | TmdbTvDetails
match dialog              → searches movies or TV based on folderType
```

There is no support for Plex collections, TMDB collection lookup, or `collectionTmdbId` linking.

---

## Changes

### Schema (`lib/schema.ts` + migration)

**`mediaItems.mediaType`** — add `"collection"` to the TypeScript enum. No SQL change: SQLite does not enforce enum constraints; this is TypeScript-only.

**`posterMatches.mediaType`** — same: add `"collection"` to the TypeScript enum.

**`posterMatches.collectionTmdbId`** — new nullable integer column. Stores the TMDB collection ID for movie directories that belong to a collection. SQL migration required:

```sql
ALTER TABLE poster_matches ADD COLUMN collection_tmdb_id INTEGER;
```

Migration file: `drizzle/migrations/0009_collection_sync.sql`

**No change to `assetFolders.type`** — collections live inside existing `"movie"` folders; no new folder type is needed.

---

### TMDB (`lib/tmdb.ts`)

**New types:**

```ts
export type TmdbCollectionDetails = {
  tmdbId: number
  mediaType: "collection"
  title: string
  originalTitle: string | null
  year: null             // collections have no release year
  overview: string | null
  posterPath: string | null
  backdropPath: string | null
}

export type TmdbCollectionPart = {
  tmdbId: number
  title: string
  year: number | null    // from release_date (null if not released)
  posterPath: string | null
  genreIds: number[]     // raw TMDB genre IDs; resolved locally later
  voteAverage: number
}
```

**`getCollectionDetails(id: number, apiKey: string)`**
- Calls `GET /3/collection/{id}`
- Returns `TmdbCollectionDetails & { parts: TmdbCollectionPart[] }`
- `parts` derived from the `parts` array in the response — each part maps `id → tmdbId`, `name → title`, `release_date.slice(0,4) → year` (null if falsy), `genre_ids → genreIds`, `vote_average → voteAverage`
- Cached at TTL_LONG (24 h), same as `getMovieDetails`/`getTvDetails`

**`searchCollections(query: string, apiKey: string)`**
- Calls `GET /3/search/collection?query={query}`
- Returns `Array<{ tmdbId: number; title: string; posterPath: string | null }>`
- Cached at TTL_SHORT (6 h), same as `searchMovies`/`searchTv`

---

### Plex API (`lib/plex.ts`)

**`fetchPlexCollections(baseUrl: string, token: string, libraryKey: string)`**
- Calls `GET /library/sections/{key}/collections?includeGuids=1`, paginated (PAGE_SIZE = 200)
- For each collection, extracts `title` and the `tmdb://` GUID (if present)
- Returns `Array<{ title: string; tmdbId: number | null }>`
- Collections with no `tmdb://` GUID return `tmdbId: null`; callers filter these out

> **Note:** The exact Plex response shape for `/library/sections/{key}/collections` should be verified against a live Plex instance before implementation. The `Guid` array format is expected to mirror the movie/TV item format (`[{ id: "tmdb://131295" }, ...]`).

---

### Sync (`lib/sync.ts`)

**`upsertMediaAndMatch` — extended signature:**

```ts
export function upsertMediaAndMatch(
  folderId: string,
  title: string,
  details: TmdbMovieDetails | TmdbTvDetails | TmdbCollectionDetails,
  matchSource: "plex" | "tmdb-id" | "imdb-id" | "search" | "manual",
  collectionTmdbId?: number | null
): void
```

The `mediaItems` insert/update uses all fields from `details` directly — `TmdbCollectionDetails` fields map cleanly to existing `mediaItems` columns (movie-specific columns like `runtime`, `certification`, `numberOfSeasons` etc. will be `undefined`/`null` for collections, which is acceptable).

The `posterMatches` insert/update includes `collectionTmdbId` when provided:

```ts
tx.insert(posterMatches)
  .values({ folderId, title, tmdbId: details.tmdbId, mediaType: details.mediaType,
            matchSource, matchedAt: now, collectionTmdbId: collectionTmdbId ?? null })
  .onConflictDoUpdate({
    target: [posterMatches.folderId, posterMatches.title],
    set: { tmdbId: details.tmdbId, mediaType: details.mediaType,
           matchSource, matchedAt: now, collectionTmdbId: collectionTmdbId ?? null },
  })
  .run()
```

---

### Collection Sync Task (`lib/plex-collection-sync.ts`)

New file, structure mirrors `lib/plex-watcher.ts`.

```ts
export async function plexCollectionSync(
  signal: AbortSignal,
  onProgress: (current: number, total: number) => void
): Promise<void>
```

**Early-exit guards** (same as `plexRecentlyAddedSync`):
```ts
if (!settings?.plexUrl || !settings.plexToken) → log "plex_not_configured", return
if (!apiKey) → log "tmdb_not_configured", return
```

**Two-pass approach** (same as `plexRecentlyAddedSync`):

**Pass 1 — collect all pending collections:**
```
for each asset folder with plexLibraryKeys:
  for each library key:
    fetchPlexCollections(plexUrl, plexToken, key)
    → filter to items where tmdbId !== null
    → for each: push { folder, title, tmdbId } to pending[]
onProgress(0, pending.length)
```

**Pass 2 — process each collection:**
```
for each { folder, title, tmdbId } of pending:
  if signal.aborted → break

  skip if posterMatches has matchSource === "manual" for (folder.id, title)

  mkdir(folder.path/title, { recursive: false })  ← no-op if EEXIST

  const { parts, ...collectionDetails } = await getCollectionDetails(tmdbId)
  upsertMediaAndMatch(folder.id, title, collectionDetails, "plex")

  for each part of parts:
    if part.year === null → skip (can't derive directory name)
    const partDirName = `${part.title} (${part.year})`
    const existing = db.select posterMatches where (folder.id, partDirName)

    if existing is null:
      // Unmatched — build a minimal TmdbMovieDetails-compatible object from part data
      // and upsert it as a movie match linked to this collection
      upsertMediaAndMatch(folder.id, partDirName, partMovieDetails, "plex", tmdbId)

    else if existing.matchSource !== "manual":
      // Already matched — only update the collection link
      db.update(posterMatches)
        .set({ collectionTmdbId: tmdbId })
        .where(eq folderId + title)
        .run()
    // if existing.matchSource === "manual" → leave untouched

  processed++
  onProgress(processed, total)
```

> **Part upsert details:** For unmatched parts, `partMovieDetails` is constructed from `TmdbCollectionPart` data. It does not trigger a full `getMovieDetails` call — the part data from the collection response is sufficient. The `genres` field is stored as `JSON.stringify(part.genreIds)` — a JSON array of integers (e.g., `"[28, 12, 14]"`). This intentionally diverges from the movie/TV format of `JSON.stringify([{id, name}])`. Genre name resolution is deferred to a future local genre cache. All other required `mediaItems` fields not present in `TmdbCollectionPart` (e.g., `overview`, `originalTitle`, `originalLanguage`, `popularity`, `status`) are set to `null`/`undefined`.

**Error handling:** per-collection try/catch; failures log a warning and increment an `errors` counter. Same pattern as `plexRecentlyAddedSync`.

---

### Task Registration

**`lib/scheduler.ts`**
```ts
"plex-collection-sync": (sig, onP) => plexCollectionSync(sig, onP),
```

**`lib/db.ts`** — seed row:
```ts
{ id: "plex-collection-sync", label: "Plex Collection Sync", enabled: 0, cronExpr: "0 */6 * * *" }
```

**`app/schedule/page.tsx`** — task description:
```ts
"plex-collection-sync": "Syncs all Plex collections. Matches collection folders and links member movies via TMDB.",
```

---

### Match Dialog (`components/match-dialog.tsx`)

When the match dialog is opened and `currentMatch?.mediaType === "collection"`, the search input queries `searchCollections` instead of `searchMovies`. No toggle or tab is shown — the search mode is determined solely by `currentMatch.mediaType`.

**Type updates in `match-dialog.tsx`:**
- `TmdbResult.mediaType` — extend to `"movie" | "tv" | "collection"`
- `matchMutation` param `mediaType` — extend to `"movie" | "tv" | "collection"`

**Result rendering:** Collection results have no year and no `voteAverage` (the `searchCollections` response only returns `tmdbId`, `title`, `posterPath`). The existing `ResultRow` component renders `{result.year ?? "Unknown year"} · ★ {result.voteAverage.toFixed(1)}`. For collection results, this line is hidden entirely (`result.mediaType === "collection"` guard). Title and poster thumbnail are shown as normal.

No change to the dialog's props or outer API. The `folderType` prop is unchanged. The collection path is triggered solely by `currentMatch.mediaType`.

**Match API route** (`app/api/asset-folders/[id]/matches/route.ts`) requires two targeted updates:

1. **`lib/validators.ts`** — `matchPosterSchema` currently uses `assetFolderTypeSchema` (`z.enum(["movie", "tv"])`) for the `mediaType` field, which would reject `"collection"`. Add a separate `matchMediaTypeSchema = z.enum(["movie", "tv", "collection"])` and use it in `matchPosterSchema`. `assetFolderTypeSchema` is unchanged (folder types remain `"movie" | "tv"`).

2. **Match route guard** — the route currently returns 400 if `mediaType !== folder.type`. Collections live inside `"movie"` folders, so this guard must allow `mediaType === "collection"` when `folder.type === "movie"`:
   ```ts
   // Before
   if (mediaType !== folder.type) return NextResponse.json(..., { status: 400 })
   // After
   const validForFolder =
     mediaType === folder.type ||
     (mediaType === "collection" && folder.type === "movie")
   if (!validForFolder) return NextResponse.json(..., { status: 400 })
   ```
   The route then calls `getCollectionDetails` when `mediaType === "collection"`, passing the result to `upsertMediaAndMatch` — same pattern as the existing `getMovieDetails`/`getTvDetails` branches.

---

## Files Changed

| File | Change |
|------|--------|
| `lib/schema.ts` | Add `"collection"` to `mediaItems.mediaType` and `posterMatches.mediaType` enums; add `collectionTmdbId` column to `posterMatches` |
| `drizzle/migrations/0009_collection_sync.sql` | `ALTER TABLE poster_matches ADD COLUMN collection_tmdb_id INTEGER` |
| `lib/tmdb.ts` | Add `TmdbCollectionDetails`, `TmdbCollectionPart`, `getCollectionDetails`, `searchCollections` |
| `lib/plex.ts` | Add `fetchPlexCollections` |
| `lib/sync.ts` | Extend `upsertMediaAndMatch` to accept `TmdbCollectionDetails`; add optional `collectionTmdbId` param |
| `lib/plex-collection-sync.ts` | New file — `plexCollectionSync` task handler |
| `lib/scheduler.ts` | Register `"plex-collection-sync"` in `TASK_HANDLERS` |
| `lib/db.ts` | Seed `"plex-collection-sync"` task row |
| `app/schedule/page.tsx` | Add task description string |
| `components/match-dialog.tsx` | Use `searchCollections` when `currentMatch?.mediaType === "collection"` |
| `app/api/asset-folders/[id]/matches/route.ts` | Handle `mediaType: "collection"` → call `getCollectionDetails`; update guard |
| `lib/validators.ts` | Add `matchMediaTypeSchema`; use it in `matchPosterSchema` |

No new API routes. No new UI pages.

---

## Edge Cases

| Case | Behaviour |
|------|-----------|
| Plex collection has no `tmdb://` GUID | Skipped — `fetchPlexCollections` returns `tmdbId: null`; filtered before processing |
| Collection directory already manually matched | Skip — `matchSource === "manual"` check at top of loop |
| Part has no `release_date` / year is null | Skipped — cannot derive `partDirName` without year |
| Part directory does not exist on disk | Not created — the sync task only creates the collection directory, not part directories |
| Part already manually matched | `collectionTmdbId` is NOT updated — manual matches are left fully untouched |
| Multiple Plex library keys return the same collection | Deduplication is not applied; the second occurrence re-upserts (idempotent, no harm) |
| Manual re-match of a collection directory | `upsertMediaAndMatch` with `matchSource: "manual"` sets `collectionTmdbId: null` — the collection link is intentionally cleared on manual re-match |
| Collection sync and plex-recently-added run concurrently | Both use per-item DB upserts which are atomic; no race condition on the SQLite level |
| `getCollectionDetails` TMDB call fails | Caught by per-collection try/catch; logged as error, task continues |
| Plex collections endpoint shape differs from expected | Noted as a verification point in the Plex API section; implementation should log and skip unexpected shapes gracefully |
| Manual match API called with `mediaType: "collection"` | Must route to `getCollectionDetails`; currently unsupported and would error — handled in the match route update |
