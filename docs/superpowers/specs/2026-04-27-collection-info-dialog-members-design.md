# Collection Info Dialog — Members & Metadata Design

**Date:** 2026-04-27  
**Status:** Approved

---

## Problem

The info dialog shows no useful data for collection-type poster cards. Collections are not matched via `posterMatches`/`mediaItems` (movie/TV path) — their match lives in `plexCollections`. As a result:

- `data.match` is always `null` for collections → dialog shows "No TMDB match" even when TMDB is matched
- `data.media` is always `null` → no title, overview, or metadata shown
- `collectionMembers` rows exist in the DB but are never surfaced in the dialog
- There is no way to see which Plex members are in a collection or which TMDB parts are missing

---

## Goal

When the info dialog is opened for a collection-type card:

1. Show collection name and overview (from TMDB, if matched)
2. Show a member list: Plex members with a present/absent indicator, plus any TMDB parts not in Plex shown as missing
3. Suppress the spurious "No TMDB match" message when the collection has a TMDB match

When TMDB is not matched, show Plex members only (no missing — total unknown).  
When no members exist, omit the members section.

---

## Scope

**In scope:**
- Fix `fetchPlexCollectionMembers` in `lib/plex.ts` to store clean Plex title + TMDB ID
- Add `memberTmdbId` column to `collectionMembers` schema + Drizzle migration
- Update `replaceCollectionMembersInTx` signature to accept the new shape
- Update all three callers of `replaceCollectionMembersInTx`
- Extend `getCollectionDetails` in `lib/tmdb.ts` to return `name`, `overview`, and `parts[]` (with each part's TMDB `id`)
- Extend the info API response with `collection.name`, `collection.overview`, `collection.members[]`
- Fix the "No TMDB match" false positive for TMDB-matched collections
- Render the members section in `components/poster-info-dialog.tsx`
- Update the `media-refresh.test.ts` fixture shape

**Out of scope:**
- Storing collection metadata (name, overview) in the DB
- Carousel UI for members (plain list only)
- Per-member poster thumbnails

---

## Data Layer

### Root cause

`fetchPlexCollectionMembers` calls `/library/metadata/{ratingKey}/children`. The Plex response includes `title` and `Guid[]` (e.g. `[{ id: "tmdb://1234" }]`) per item, but the current code discards both and only stores `basename(dirname(file))` — a filesystem dir name. Fix: store `title` and the parsed TMDB ID instead.

---

### `lib/schema.ts` — extend `collectionMembers`

Add a nullable `memberTmdbId` column:

```ts
collectionMembers = sqliteTable("collection_members", {
  collectionId: text("collection_id").notNull().references(...),
  memberTitle:  text("member_title").notNull(),   // clean Plex title (was dir name)
  memberTmdbId: integer("member_tmdb_id"),        // NEW — nullable
}, ...)
```

Add a Drizzle migration SQL file: `ALTER TABLE collection_members ADD COLUMN member_tmdb_id INTEGER;`

---

### `lib/plex.ts` — fix `fetchPlexCollectionMembers`

Change return type from `Array<{ dirName: string }>` to `Array<{ title: string; tmdbId: number | null }>`.

Add `includeGuids=1` to the request URL params so Plex returns `Guid[]` on each item.

Extract per-item:
- `title`: `item.title ?? ""`
- `tmdbId`: `parseTmdbGuid(item.Guid?.map(g => g.id) ?? [])` — `parseTmdbGuid` is already exported from this file

Remove the `basename(dirname(file))` logic entirely (no longer used).

---

### `lib/plex-collection-sync.ts` — update `replaceCollectionMembersInTx`

Change the `members` parameter type from `Array<{ dirName: string }>` to `Array<{ title: string; tmdbId: number | null }>`.

Update the insert to store `memberTitle: title` and `memberTmdbId: tmdbId`.

---

### Three callers of `replaceCollectionMembersInTx`

All three pass the output of `fetchPlexCollectionMembers` directly — no other changes needed to their logic:

| File | Line area |
|------|-----------|
| `lib/plex-collection-sync.ts` | `plexCollectionSync` — `members` passed from `fetchPlexCollectionMembers` |
| `lib/media-refresh.ts` | `refreshCardData` — same pattern |
| `app/api/asset-folders/[id]/collections/match/route.ts` | `POST` handler — same pattern |

---

### `lib/tmdb.ts` — extend `getCollectionDetails`

The function already fetches `/3/collection/{id}`. Extend the return type:

```ts
{
  tmdbPosterPath: string | null
  name: string | null
  overview: string | null
  parts: { id: number; title: string; year: number | null }[]
}
```

Each part in the TMDB response has `id` (the movie's TMDB ID), `title`, and `release_date`. Extract year from `release_date` first 4 chars (parsed as int, null if absent/unparseable).

No new fetch — same endpoint, same cache TTL.

---

### `app/api/asset-folders/[id]/posters/[title]/info/route.ts`

When `collectionRow` is present:

1. Query `collectionMembers WHERE collectionId = collectionRow.id` → `members: { memberTitle, memberTmdbId }[]`
2. Call `getSettings()` to get `apiKey = settings?.tmdbApiKey ?? ""`
3. If `collectionRow.tmdbId` set and `apiKey` non-empty → call `getCollectionDetails(tmdbId, apiKey)` → `{ name, overview, parts }`
4. Build member list:
   - **With TMDB:** For each part `{ id, title, year }`, check `members.some(m => m.memberTmdbId === part.id)`. Emit `{ title: part.title, year, inPlex }`. Sort by year ascending (nulls last).
   - **Without TMDB:** `members.map(m => ({ title: m.memberTitle, year: null, inPlex: true }))`. Sort alphabetically.
5. Response adds to the `collection` object:

```ts
collection: {
  id: string
  tmdbId: number | null
  name: string | null
  overview: string | null
  members: { title: string; year: number | null; inPlex: boolean }[]
} | null
```

`media` and `match` remain `null` for collections — no change.

---

### `lib/__tests__/media-refresh.test.ts`

The test mocks `fetchPlexCollectionMembers` and asserts the mock value is passed to `replaceCollectionMembersInTx`. Update the `members` fixture shape from `{ dirName: string }[]` to `{ title: string; tmdbId: number | null }[]`.

---

## UI Changes

### `components/poster-info-dialog.tsx`

#### Type update

Add to `PosterInfoResponse`:
```ts
collection: {
  id: string
  tmdbId: number | null
  name: string | null
  overview: string | null
  members: { title: string; year: number | null; inPlex: boolean }[]
} | null
```

#### Header title fallback chain

Current: `data.media?.title ?? data.dirTitle ?? dirTitle`  
Updated: `data.media?.title ?? data.collection?.name ?? data.dirTitle ?? dirTitle`

#### "No TMDB match" suppression

Current condition shows `"No TMDB match"` when `!data.match`.  
Updated: also suppress when `data.collection?.tmdbId` is set.

```ts
{!data.match && !data.collection?.tmdbId && (
  <p className="text-sm text-muted-foreground mb-3">No TMDB match</p>
)}
```

#### Overview for collections

When `data.collection?.overview` is set and `data.media` is null, render the overview in the metadata column in the same style as `data.media.overview`.

#### Members section

Rendered after the season carousel block (mutually exclusive — collections never have seasons). Condition: `data.collection?.members.length > 0`.

Structure:
```
Collection Members         [N / M in Plex]  ← if TMDB matched
Collection Members         [N in Plex]      ← if Plex-only
──────────────────────────────────────────
✓  The Avengers (2012)
✓  Avengers: Age of Ultron (2015)
✗  Avengers: Endgame (2019)               ← muted text
✗  Avengers: Secret Wars (2026)           ← muted text
```

- `<Separator className="my-4" />` before section
- Header row: `"Collection Members"` label (same style as `"Season Posters"`) + count on the right
- Count: `"N / M in Plex"` when `tmdbId` is set, `"N in Plex"` otherwise
- Member list wrapped in `<ScrollArea className="max-h-64">` — caps height for large collections (MCU, Disney, etc.) without blowing out the dialog. Add `ScrollArea` to the imports from `@/components/ui/scroll-area`.
- `<ul>` inside ScrollArea, each item: icon + title + year
  - Present: `CheckCircle2` with `text-green-500`, normal text weight
  - Missing: `XCircle` with `text-destructive`, `text-muted-foreground` text
- No carousel, no thumbnails, no virtualization (text-only rows are cheap)

#### No other changes

No layout, spacing, or cosmetic changes outside the above.

---

## `app/api/tmdb/collection-images/route.ts` — fix member resolution

The editor image picker already fetches member images via this route. It currently resolves member TMDB IDs by joining `collectionMembers.memberTitle` against `posterMatches.title` (the same broken dir-name lookup). After the schema fix, `memberTmdbId` is stored directly — remove the `posterMatches` join entirely.

Current step 3:
```ts
// Resolve member tmdbIds via posterMatches (same folderId)
const memberTitles = memberRows.map((r) => r.memberTitle)
const matches = db.select().from(posterMatches)
  .where(and(eq(posterMatches.folderId, folderId), inArray(posterMatches.title, memberTitles)))
  ...
```

Replaced with:
```ts
const memberTmdbIds = memberRows
  .map((r) => r.memberTmdbId)
  .filter((id): id is number => id !== null)
```

Then pass `memberTmdbIds` directly into `fetchMember` — no `MemberMatch` type needed, no folderId join, no `posterMatches` import. The `fetchMember` function signature simplifies to `(tmdbId: number)`.

This is the same pattern as `tv-images/route.ts` which fetches season images using season numbers from the DB directly via `Promise.all([fetchShow(), ...seasonNumbers.map(fetchSeason)])`.

---

## Files Changed

| File | Change |
|------|--------|
| `lib/schema.ts` | Add `memberTmdbId` column to `collectionMembers` |
| `drizzle/migrations/*.sql` | `ALTER TABLE collection_members ADD COLUMN member_tmdb_id INTEGER` |
| `lib/plex.ts` | Fix `fetchPlexCollectionMembers` — return `title` + `tmdbId`, add `includeGuids=1` |
| `lib/plex-collection-sync.ts` | Update `replaceCollectionMembersInTx` parameter type and insert |
| `lib/media-refresh.ts` | Caller — type updates only, no logic change |
| `app/api/asset-folders/[id]/collections/match/route.ts` | Caller — type updates only, no logic change |
| `lib/tmdb.ts` | Extend `getCollectionDetails` — return `name`, `overview`, `parts[].id` |
| `app/api/asset-folders/[id]/posters/[title]/info/route.ts` | Add members + metadata to response (simple TMDB ID comparison) |
| `components/poster-info-dialog.tsx` | Update type, header fallback, "No TMDB match" fix, overview, members section |
| `app/api/tmdb/collection-images/route.ts` | Replace `posterMatches` join with direct `memberTmdbId` lookup |
| `lib/__tests__/media-refresh.test.ts` | Update `members` fixture shape |

---

## Edge Cases

| Case | Behaviour |
|------|-----------|
| Collection has no TMDB match | Show Plex members only, all `inPlex: true`, count reads `"N in Plex"` |
| Collection has TMDB match but `getCollectionDetails` fails | Log warning with `logger.warn`, fall back to Plex-only members |
| Collection has no Plex members yet | `members: []` → section hidden |
| TMDB part has no `release_date` | `year: null`, sorted last |
| Plex member has no TMDB GUID in Plex | `memberTmdbId: null` stored; that member won't match any TMDB part |
| `apiKey` missing or empty | `getCollectionDetails` not called; Plex-only path |
| Existing `collectionMembers` rows from before migration | `memberTmdbId` will be null; next sync/refresh rewrites them correctly |
