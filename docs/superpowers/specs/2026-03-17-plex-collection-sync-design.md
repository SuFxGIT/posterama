# Plex Collection Sync — Design Spec (v2)

## Goal

Add automatic matching for Plex collections. A new scheduled task fetches all Plex
collections across registered asset folders, creates their directories, and records
them in a dedicated `plex_collections` table. Membership is stored in a
`collection_members` junction table enabling bidirectional lookup (collection → movies,
movie → collections). TMDB enrichment (poster path, TMDB ID) is attempted via exact
title search — Plex-only match succeeds even when TMDB yields nothing. Stale
collections (removed from Plex) are deleted from the DB on each sync run.

---

## Why a Separate Table

`mediaItems` uses `(tmdbId, mediaType)` as its composite primary key. Collections
matched via Plex alone have no TMDB ID; NULL cannot be part of a SQLite unique
constraint. Squeezing collections into `posterMatches` would require making
`tmdbId` nullable and forking every downstream query. A dedicated table avoids
both problems and keeps `mediaItems` / `posterMatches` as pure TMDB movie/TV stores.

---

## Current Behaviour

```
posterMatches.mediaType   → enum ["movie", "tv"]
mediaItems.mediaType      → enum ["movie", "tv"]
plex-watcher.ts           → inline GUID parsing duplicated locally
no collection table, no member table, no collection sync task
```

---

## Changes

### Schema (`lib/schema.ts` + migration)

**No changes to `mediaItems` or `posterMatches`.**

**New table — `plex_collections`:**

```ts
export const plexCollections = sqliteTable(
  "plex_collections",
  {
    id: text("id").primaryKey(),                    // nanoid
    folderId: text("folder_id").notNull()
      .references(() => assetFolders.id, { onDelete: "cascade" }),
    title: text("title").notNull(),                 // directory name = Plex collection title
    plexRatingKey: text("plex_rating_key"),         // for re-fetching children
    summary: text("summary"),                       // Plex description
    tmdbId: integer("tmdb_id"),                     // nullable; from TMDB exact-match search
    tmdbPosterPath: text("tmdb_poster_path"),       // nullable; from TMDB search result
    matchedAt: integer("matched_at").notNull(),
  },
  (t) => [uniqueIndex("uq_plex_collections_folder_title").on(t.folderId, t.title)]
)

export type PlexCollection = typeof plexCollections.$inferSelect
export type NewPlexCollection = typeof plexCollections.$inferInsert
```

**New table — `collection_members`:**

```ts
export const collectionMembers = sqliteTable(
  "collection_members",
  {
    collectionId: text("collection_id").notNull()
      .references(() => plexCollections.id, { onDelete: "cascade" }),
    memberTitle: text("member_title").notNull(),    // directory name of member movie/show
  },
  (t) => [primaryKey({ columns: [t.collectionId, t.memberTitle] })]
)

export type CollectionMember = typeof collectionMembers.$inferSelect
```

Note: `uniqueIndex` must be added to the import from `"drizzle-orm/sqlite-core"`.

**Migration file:** `drizzle/migrations/0009_collection_sync.sql`

```sql
CREATE TABLE plex_collections (
  id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL REFERENCES asset_folders(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  plex_rating_key TEXT,
  summary TEXT,
  tmdb_id INTEGER,
  tmdb_poster_path TEXT,
  matched_at INTEGER NOT NULL,
  UNIQUE(folder_id, title)
);

CREATE TABLE collection_members (
  collection_id TEXT NOT NULL REFERENCES plex_collections(id) ON DELETE CASCADE,
  member_title TEXT NOT NULL,
  PRIMARY KEY (collection_id, member_title)
);
```

---

### TMDB (`lib/tmdb.ts`)

**New type:**

```ts
export type TmdbCollectionSearchResult = {
  tmdbId: number
  title: string
  posterPath: string | null
}
```

**New function — `searchCollections(query, apiKey)`:**
- Calls `GET /3/search/collection?query={query}`
- Returns `TmdbCollectionSearchResult[]`
- Cached at TTL_SHORT (6 h), same pattern as `searchMovies`

No `getCollectionDetails` call needed — the search result supplies the `posterPath`
required for display without a second TMDB round trip.

---

### Plex API (`lib/plex.ts`)

**Extract `parseTmdbGuid` as an exported helper** (DRY fix — currently duplicated
inline in `plex-watcher.ts`):

```ts
export function parseTmdbGuid(guids: string[]): number | null {
  const guid = guids.find((g) => g.startsWith("tmdb://"))
  if (!guid) return null
  const id = parseInt(guid.slice("tmdb://".length), 10)
  return Number.isFinite(id) ? id : null
}
```

`lib/plex-watcher.ts` imports `parseTmdbGuid` and drops its inline equivalent
(lines 122–138 reduced to one call).

---

**New function — `fetchPlexCollections`:**

```ts
export async function fetchPlexCollections(
  baseUrl: string,
  token: string,
  libraryKey: string
): Promise<Array<{ title: string; ratingKey: string; summary: string | null }>>
```

- Calls `GET /library/sections/{key}/all?type=18` (type 18 = collections), paginated
  with PAGE_SIZE = 200.
- Extracts `title`, `ratingKey`, and `summary` from each item.
- Collections do **not** expose TMDB GUIDs — TMDB enrichment is done separately via
  title search, not GUID extraction.

Response shape per item (relevant fields only):
```ts
type PlexCollectionItem = {
  ratingKey: string
  title: string
  summary?: string
}
```

---

**New function — `fetchPlexCollectionMembers`:**

```ts
export async function fetchPlexCollectionMembers(
  baseUrl: string,
  token: string,
  ratingKey: string
): Promise<Array<{ dirName: string }>>
```

- Calls `GET /library/metadata/{ratingKey}/children`, paginated with PAGE_SIZE = 200.
- Extracts `dirName = basename(dirname(file))` from `Media[0].Part[0].file` for each
  child (all members are movies — same dirname extraction as existing movie handling).
- Items with no `Media[0].Part[0].file` are skipped.
- No TMDB GUID extraction — member movie matching is the library sync's responsibility.

---

### TMDB Exact-Match Title Cleaning

Module-private helper inside `lib/plex-collection-sync.ts`:

```ts
function cleanTitle(title: string): string {
  return title
    .replace(/[:\-–—!?'"",]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
}
```

Match logic:
```ts
const results = await searchCollections(title, apiKey)
const cleaned = cleanTitle(title)
const exactMatch = results.find((r) => cleanTitle(r.title) === cleaned) ?? null
// exactMatch → { tmdbId, posterPath } or null
```

If no exact match: `tmdbId` and `tmdbPosterPath` are stored as `null`. The collection
is still recorded as Plex-matched.

---

### Collection Sync Task (`lib/plex-collection-sync.ts`)

New file, structure mirrors `lib/plex-watcher.ts`.
Imports `nanoid` from `"nanoid"`.

```ts
export async function plexCollectionSync(
  signal: AbortSignal,
  onProgress: (current: number, total: number) => void
): Promise<void>
```

**Early-exit guards:**
```ts
if (!settings?.plexUrl || !settings.plexToken) → log "plex_not_configured", return
// TMDB key absence is non-fatal: enrichment is skipped per collection, sync continues
const apiKey = settings.tmdbApiKey ?? ""
```

**Module-private async helper — `tryTmdbEnrich`:**
```ts
async function tryTmdbEnrich(
  title: string,
  apiKey: string
): Promise<{ tmdbId: number; tmdbPosterPath: string | null } | null> {
  if (!apiKey) return null
  const results = await searchCollections(title, apiKey)
  const cleaned = cleanTitle(title)
  const match = results.find((r) => cleanTitle(r.title) === cleaned) ?? null
  if (!match) return null
  return { tmdbId: match.tmdbId, tmdbPosterPath: match.posterPath }
}
```

**Two-pass approach:**

**Pass 1 — collect all pending collections across all folders:**

```
pending:       Array<{ folder, title, ratingKey, summary }>
syncedFolders: Set<folderId>   ← tracks folders with fully successful fetches

for each asset folder with plexLibraryKeys:
  allFetched = true
  for each library key:
    try:
      items = fetchPlexCollections(plexUrl, plexToken, key)
      for each { title, ratingKey, summary }:
        push { folder, title, ratingKey, summary }
    catch:
      log warning; allFetched = false
  if allFetched: syncedFolders.add(folder.id)

onProgress(0, pending.length)
```

**Pass 2 — process each collection:**
```
for each { folder, title, ratingKey, summary } of pending:
  if signal.aborted → break

  // 1. Create directory — no-op if EEXIST
  mkdir(join(folder.path, title), { recursive: false })

  // 2. Fetch members from Plex (paginated)
  const members = await fetchPlexCollectionMembers(plexUrl, plexToken, ratingKey)
  // members: Array<{ dirName }>

  // 3. Optional TMDB exact-match enrichment
  const enriched = await tryTmdbEnrich(title, apiKey)
  // enriched → { tmdbId, tmdbPosterPath } | null

  // 4. Upsert plex_collections row; use .returning().get() to get id for member ops
  //    Pattern matches upsertSettings() in lib/db.ts
  db.transaction((tx) => {
    const row = tx.insert(plexCollections)
      .values({ id: nanoid(), folderId: folder.id, title, plexRatingKey: ratingKey,
                summary: summary ?? null,
                tmdbId: enriched?.tmdbId ?? null,
                tmdbPosterPath: enriched?.tmdbPosterPath ?? null,
                matchedAt: Date.now() })
      .onConflictDoUpdate({
        target: [plexCollections.folderId, plexCollections.title],
        set: { plexRatingKey: ratingKey, summary: summary ?? null,
               tmdbId: enriched?.tmdbId ?? null,
               tmdbPosterPath: enriched?.tmdbPosterPath ?? null,
               matchedAt: Date.now() },
      })
      .returning({ id: plexCollections.id })
      .get()                               // single row guaranteed

    // 5. Replace collection_members (full replace — reflects current Plex state)
    tx.delete(collectionMembers)
      .where(eq(collectionMembers.collectionId, row.id))
      .run()
    for (const { dirName } of members) {
      tx.insert(collectionMembers)
        .values({ collectionId: row.id, memberTitle: dirName })
        .run()
    }
  })

  processed++
  onProgress(processed, pending.length)
```

**Stale collection cleanup** — runs after Pass 2, before function returns.
Only runs for folders in `syncedFolders` (i.e. all library keys fetched successfully —
prevents deleting valid rows when a Plex fetch error gives an incomplete picture).

```ts
for (const folderId of syncedFolders) {
  const seenTitles = pending
    .filter((p) => p.folder.id === folderId)
    .map((p) => p.title)

  // Single DELETE per folder using notInArray — cascade removes collection_members
  if (seenTitles.length > 0) {
    db.delete(plexCollections)
      .where(and(
        eq(plexCollections.folderId, folderId),
        notInArray(plexCollections.title, seenTitles)
      ))
      .run()
  } else {
    // No collections returned at all — delete everything for this folder
    db.delete(plexCollections)
      .where(eq(plexCollections.folderId, folderId))
      .run()
  }
}
```

> **Cleanup scope:** Only folders for which all library key fetches succeeded are
> cleaned up. Partial fetch failures leave existing rows intact to avoid data loss.

> **Member upsert policy:** The collection sync writes junction records only. It does
> NOT create or modify `posterMatches` entries for member movies — that is the
> library sync's responsibility. The junction table provides the bidirectional link.

**Error handling:** per-collection try/catch; failures log a warning and continue.
Same pattern as `plexRecentlyAddedSync`.

---

### Task Registration

**`lib/scheduler.ts`:**
```ts
"plex-collection-sync": (sig, onP) => plexCollectionSync(sig, onP),
```

**`lib/db.ts`** — seed row:
```ts
{ id: "plex-collection-sync", label: "Plex Collection Sync", enabled: 0, cronExpr: "0 */6 * * *" }
```

**`app/schedule/page.tsx`** — task description:
```ts
"plex-collection-sync": "Syncs Plex collections. Creates collection directories and links member movies.",
```

---

### Poster Grid (`lib/posters.ts` + API route + grid component)

**`lib/posters.ts` — extend `PosterItem`:**

```ts
export type PosterItem = {
  dirTitle: string
  displayTitle: string
  year: number | null
  isMatched: boolean
  isCollection: boolean   // NEW — true when dirTitle is in plex_collections
  thumbUrl: string
  hasPoster: boolean
  modifiedAt: number
}
```

**`app/api/asset-folders/[id]/posters/route.ts`:**

After building the existing `matchMap`, also query `plex_collections`:

```ts
const collectionRows = db
  .select({ title: plexCollections.title })
  .from(plexCollections)
  .where(eq(plexCollections.folderId, id))
  .all()

const collectionSet = new Set(collectionRows.map((r) => r.title))
```

When building each `PosterItem`:
- `isCollection = collectionSet.has(e.name)`
- If `isCollection`: `isMatched = true`, `year = null`, `displayTitle = e.name`
- Otherwise: existing `matchMap` logic unchanged

**`components/poster-card.tsx` — add `isCollection` prop and explicit badge logic:**

The existing badge logic (`isMatched && year === null → "Collection"`) is fragile:
any TMDB-matched movie with no release year would incorrectly show "Collection". Drive
the badge explicitly via a new prop instead.

Add `isCollection: boolean` to `PosterCardProps`:
```ts
type PosterCardProps = {
  ...
  isCollection: boolean
}
```

Replace the badge block (lines 104–109):
```tsx
// Before
{isMatched ? (
  year ? (
    <Badge variant="secondary">{year}</Badge>
  ) : (
    <Badge variant="outline">Collection</Badge>
  )
) : (
  <Badge variant="destructive">Unmatched</Badge>
)}

// After
{isCollection ? (
  <Badge variant="outline">Collection</Badge>
) : isMatched ? (
  year ? <Badge variant="secondary">{year}</Badge> : null
) : (
  <Badge variant="destructive">Unmatched</Badge>
)}
```

**`components/poster-grid.tsx` — pass `isCollection` to `PosterCard` and suppress match eligibility:**

`isCollection` must be read from `PosterItem` and used to exclude collection cards
from match eligibility (collections have no match dialog in this release):

```ts
// Before (line 224):
isMatchEligible={poster.isMatched || parseDirectoryTitle(poster.dirTitle).strategy !== "none"}

// After:
isMatchEligible={!poster.isCollection && (poster.isMatched || parseDirectoryTitle(poster.dirTitle).strategy !== "none")}
```

Also pass `isCollection` to `PosterCard`:
```tsx
<PosterCard
  ...
  isCollection={poster.isCollection}
  isMatchEligible={!poster.isCollection && (...)}
  ...
/>
```

### Schedule Page (`app/schedule/page.tsx`)

The `plex-collection-sync` task belongs in the existing `PlexCard` alongside
`plex-recently-added`, following the same grouped pattern as `SyncCard`.

**Changes:**

1. Add description to `SYNC_DESCRIPTIONS`:
```ts
"plex-collection-sync": "Syncs Plex collections. Creates collection directories and links member movies.",
```

2. Extend `PlexCard` to accept both Plex tasks (mirrors `SyncCard` which takes two tasks):
```tsx
function PlexCard({
  recentlyAddedTask,
  collectionSyncTask,
  isCancelling, cancelVariables, onRun, onCancel, onPatch,
}: {
  recentlyAddedTask: ScheduledTaskResponse
  collectionSyncTask: ScheduledTaskResponse
  isCancelling: boolean
  cancelVariables: string | undefined
  onRun: (id: string) => void
  onCancel: (id: string) => void
  onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string }) => void
}) {
  return (
    <TaskCard icon={Tv} title="Plex">
      <TaskSection
        task={recentlyAddedTask}
        icon={Rss}
        description={SYNC_DESCRIPTIONS["plex-recently-added"]!}
        isCancelling={isCancelling && cancelVariables === recentlyAddedTask.id}
        onRun={onRun} onCancel={onCancel} onPatch={onPatch}
      />
      <Separator />
      <TaskSection
        task={collectionSyncTask}
        icon={Library}      {/* lucide-react icon — import at top */}
        description={SYNC_DESCRIPTIONS["plex-collection-sync"]!}
        isCancelling={isCancelling && cancelVariables === collectionSyncTask.id}
        onRun={onRun} onCancel={onCancel} onPatch={onPatch}
      />
    </TaskCard>
  )
}
```

3. Add task lookup and pass to `PlexCard` in the page render:
```ts
const plexCollectionTask = tasks.find((t) => t.id === "plex-collection-sync")

// In JSX — render PlexCard only when both tasks exist:
{plexWatcherTask && plexCollectionTask && (
  <PlexCard
    recentlyAddedTask={plexWatcherTask}
    collectionSyncTask={plexCollectionTask}
    isCancelling={cancelMutation.isPending}
    cancelVariables={cancelMutation.variables}
    onRun={(id) => runNowMutation.mutate(id)}
    onCancel={(id) => cancelMutation.mutate(id)}
    onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
  />
)}
```

---

## Files Changed

| File | Change |
|------|--------|
| `lib/schema.ts` | Add `plexCollections`, `collectionMembers` tables + types; add `uniqueIndex` import |
| `drizzle/migrations/0009_collection_sync.sql` | CREATE TABLE for both new tables |
| `lib/tmdb.ts` | Add `TmdbCollectionSearchResult`, `searchCollections` |
| `lib/plex.ts` | Export `parseTmdbGuid`; add `fetchPlexCollections`, `fetchPlexCollectionMembers` |
| `lib/plex-watcher.ts` | Use imported `parseTmdbGuid` (DRY fix, ~15 lines → 1 call) |
| `lib/plex-collection-sync.ts` | New — `plexCollectionSync` task handler |
| `lib/scheduler.ts` | Register `"plex-collection-sync"` in `TASK_HANDLERS` |
| `lib/db.ts` | Seed `"plex-collection-sync"` task row |
| `app/schedule/page.tsx` | Add task description string |
| `lib/posters.ts` | Extend `PosterItem` with `isCollection: boolean` |
| `app/api/asset-folders/[id]/posters/route.ts` | Query `plex_collections`; set `isCollection`, `isMatched`, `year` for collection items |
| `components/poster-card.tsx` | Add `isCollection` prop; explicit Collection badge (replaces fragile `year === null` heuristic) |
| `components/poster-grid.tsx` | Pass `isCollection` to `PosterCard`; suppress match eligibility for collections |
| `app/schedule/page.tsx` | Add description; extend `PlexCard` to render both Plex tasks |

No new API routes. No changes to `mediaItems`, `posterMatches`, match dialog, or
validators.

---

## Edge Cases

| Case | Behaviour |
|------|-----------|
| Plex collection has no TMDB exact match | Stored with `tmdbId: null`, `tmdbPosterPath: null` — shown as "Collection" in grid |
| TMDB API key not configured | Enrichment skipped; Plex-only match proceeds normally |
| Collection directory already exists on disk | `mkdir` → EEXIST caught and ignored |
| Multiple library keys return the same collection title | Second upsert is idempotent (unique on `folderId + title`); members fully replaced |
| Collection removed from Plex | Stale cleanup deletes the `plex_collections` row; `collection_members` cascade-deleted |
| Member directory does not exist on disk | Junction record written regardless — library sync creates the movie match when it runs |
| A movie belongs to multiple collections | Each collection writes its own junction record; multiple `collection_members` rows share the same `memberTitle` |
| `fetchPlexCollectionMembers` call fails | Per-collection catch; collection row still upserted without members; logged as warning |
| Plex `/all?type=18` item missing `ratingKey` or `title` | Skip item; log debug |
| Collection sync and library sync run concurrently | No shared tables — completely independent, no conflict |
| Manual match override for collections | Not supported in this release — deferred to a future spec |
