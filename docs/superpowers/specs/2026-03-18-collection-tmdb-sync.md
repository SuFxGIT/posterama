# Collection TMDB Enrichment in Quick/Full Sync — Design Spec

## Goal

During quick and full sync (`syncFolder` / `syncAllFolders`), collection directories that are known Plex collections but have no TMDB match yet should be enriched with `tmdbId` and `tmdbPosterPath` from the TMDB collections API — the same data the Plex collection sync already stores.

## Background

`syncFolder` processes every subdirectory of an asset folder. Directories whose name contains no parseable ID or year (`parseDirectoryTitle` → strategy `"none"`) are unconditionally skipped. Plex collection directories (e.g. `"Avengers Collection"`) always fall into this category.

TMDB enrichment for these directories already works in `plexCollectionSync` via a local `tryTmdbEnrich` helper, but that helper is private and the logic is duplicated. Quick/full sync currently never enriches collections at all.

## Changes

### 1. `lib/tmdb.ts` — new exported helper

```ts
export async function findBestCollectionMatch(
  title: string,
  apiKey: string
): Promise<{ tmdbId: number; tmdbPosterPath: string | null } | null>
```

- Calls `searchCollections(title, apiKey)`
- Normalises both the query title and each result title with `cleanTitle` (strip punctuation, collapse whitespace, lowercase)
- Returns the first result whose normalised title exactly matches, or `null` if none
- Catches all errors internally and returns `null` — enrichment is always non-blocking
- `cleanTitle` remains a private module-level function in `lib/tmdb.ts`

### 2. `lib/plex-collection-sync.ts` — remove duplication

- Delete local `cleanTitle` and `tryTmdbEnrich`
- Import and call `findBestCollectionMatch` from `lib/tmdb.ts` instead
- No behaviour change

### 3. `lib/sync.ts` — collection enrichment in `syncFolder`

**Import addition:**

Add `plexCollections` to the existing schema import in `lib/sync.ts` (currently imports `assetFolders`, `mediaItems`, `posterMatches`, `parsePlexKeys`).

**Before the main loop:**

Query `plexCollections` for the current `folderId` and build a `Map<title, { id: string; tmdbId: number | null }>`.

**In the strategy `"none"` branch:**

```ts
const col = collectionMap.get(title)
if (col && (force || col.tmdbId === null)) {
  const enriched = await findBestCollectionMatch(title, apiKey)
  if (enriched) {
    db.update(plexCollections)
      .set({ tmdbId: enriched.tmdbId, tmdbPosterPath: enriched.tmdbPosterPath, matchedAt: Date.now() })
      .where(eq(plexCollections.id, col.id))
      .run()
    matched++
  } else {
    skipped++
  }
} else {
  skipped++
}
onProgress?.(1)
continue
```

- `force=false`: only enriches collections where `tmdbId === null`
- `force=true`: re-enriches all known collections (consistent with how force re-matches media items)
- `matched` / `skipped` counters and `onProgress` are called in all paths — no change to progress reporting shape

## What Does Not Change

- Schema — no new columns or tables
- `syncAllFolders` — calls `syncFolder` per folder; collection enrichment is transparent
- Plex collection sync (`plexCollectionSync`) — still enriches during its own pass; the two are additive
- `collectionMatches` API (`/api/asset-folders/[id]/collections`) — reads from `plexCollections` as before

## Error Handling

`findBestCollectionMatch` never throws. If TMDB is unreachable or returns no match, the collection is counted as skipped and the next sync will retry (since `tmdbId` remains `null`).

## Out of Scope

- Storing richer TMDB collection metadata (backdrop, parts list, overview) — not requested
- Matching collections that are not in `plexCollections` (e.g. manually created collection directories)
