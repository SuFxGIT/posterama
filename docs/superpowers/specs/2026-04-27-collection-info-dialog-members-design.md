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

When TMDB is not matched, show Plex members only (all ✓ — no TMDB parts to compare against).  
When there is no TMDB match and no Plex members exist, omit the members section.

---

## Scope

**In scope:**
- Fix `fetchPlexCollectionMembers` in `lib/plex.ts` to store clean Plex title + TMDB ID
- Add `memberTmdbId` column to `collectionMembers` schema + Drizzle migration
- Update `replaceCollectionMembersInTx` signature to accept the new shape
- Update all three callers of `replaceCollectionMembersInTx`
- Extend `getCollectionDetails` in `lib/tmdb.ts` to return `name`, `overview`, and `parts[]` (with each part's TMDB `id`)
- Extend the info API response with `collection.name`, `collection.overview`, `collection.members[]`
- Suppress "No TMDB match" for all collection-type cards (collections never match via `posterMatches`)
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

Add two nullable columns:

```ts
collectionMembers = sqliteTable("collection_members", {
  collectionId:    text("collection_id").notNull().references(...),
  memberTitle:     text("member_title").notNull(),        // clean Plex title (was dir name)
  memberTmdbId:    integer("member_tmdb_id"),             // NEW — nullable
  memberMediaType: text("member_media_type"),             // NEW — "movie" | "tv" | null
}, ...)
```

Add a new Drizzle migration file following the existing naming convention (`drizzle/migrations/000N_<slug>.sql`). Content:
```sql
ALTER TABLE collection_members ADD COLUMN member_tmdb_id INTEGER;
ALTER TABLE collection_members ADD COLUMN member_media_type TEXT;
```

---

### `lib/plex.ts` — fix `fetchPlexCollectionMembers`

Change return type from `Array<{ dirName: string }>` to `Array<{ title: string; tmdbId: number | null; mediaType: "movie" | "tv" | null }>`.

Add `type?: string` to `PlexMetadata` — Plex returns this field on each metadata item (`"movie"`, `"show"`, `"episode"`, etc.).

Add `includeGuids=1` to the request URL params so Plex returns `Guid[]` on each item.

Extract per-item:
- `title`: `item.title ?? ""`
- `tmdbId`: `parseTmdbGuid(item.Guid?.map(g => g.id) ?? [])` — `parseTmdbGuid` is already exported from this file
- `mediaType`: `item.type === "movie" ? "movie" : item.type === "show" ? "tv" : null`

Remove the `basename(dirname(file))` logic entirely. The `Media` field on `PlexMetadata` is no longer accessed in this function — remove it from the type if nothing else uses it, otherwise leave the type alone.

---

### `lib/plex-collection-sync.ts` — update `replaceCollectionMembersInTx`

Change the `members` parameter type from `Array<{ dirName: string }>` to `Array<{ title: string; tmdbId: number | null; mediaType: "movie" | "tv" | null }>`.

Update the insert to store `memberTitle: title`, `memberTmdbId: tmdbId`, and `memberMediaType: mediaType`.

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

Add to imports:
- `getSettings` added to the existing `@/lib/db` import
- `collectionMembers` added to the existing `@/lib/schema` import
- `getCollectionDetails` imported from `@/lib/tmdb`

When `collectionRow` is present:

1. Query `collectionMembers WHERE collectionId = collectionRow.id` → `members: { memberTitle, memberTmdbId }[]`
2. Call `getSettings()` to get `apiKey = settings?.tmdbApiKey ?? ""`
3. If `collectionRow.tmdbId` set and `apiKey` non-empty → call `getCollectionDetails(tmdbId, apiKey)` inside a try/catch. On success: `tmdbDetails = { name, overview, parts }`. On failure: `logger.warn(...)`, `tmdbDetails = null`.
4. Compute name and overview with Plex fallback:
   - `name = tmdbDetails?.name ?? collectionRow.title`
   - `overview = tmdbDetails?.overview ?? collectionRow.summary ?? null`
5. Build member list:
   - **With TMDB:** For each part `{ id, title, year }`, check `members.some(m => m.memberTmdbId === part.id)`. Emit `{ title: part.title, year, inPlex }`. Sort by year ascending (nulls last). This covers both Scenario 1 (Plex+TMDB — some ✓, some ✗) and Scenario 3 (TMDB-only — all ✗, `inPlex: false`).
   - **Without TMDB (Plex-only):** `members.map(m => ({ title: m.memberTitle, year: null, inPlex: true }))`. Sort alphabetically.
6. Response adds to the `collection` object:

```ts
collection: {
  id: string
  tmdbId: number | null
  name: string | null        // TMDB name ?? Plex title
  overview: string | null    // TMDB overview ?? Plex summary ?? null
  members: { title: string; year: number | null; inPlex: boolean }[]
} | null
```

`media` and `match` remain `null` for collections — no change.

---

### `lib/__tests__/media-refresh.test.ts`

The test mocks `fetchPlexCollectionMembers` and asserts the mock value is passed to `replaceCollectionMembersInTx`. Update the `members` fixture shape from `{ dirName: string }[]` to `{ title: string; tmdbId: number | null; mediaType: "movie" | "tv" | null }[]`.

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
Updated: suppress for **all** collection cards — collections have their own display and never go through `posterMatches`.

```ts
{!data.match && !data.collection && (
  <p className="text-sm text-muted-foreground mb-3">No TMDB match</p>
)}
```

#### Overview for collections

When `data.collection?.overview` is set and `data.media` is null, render:
```tsx
<p className="text-xs leading-relaxed mb-2">{data.collection.overview}</p>
```
This matches the existing `data.media.overview` rendering at line 247 of the file.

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
- Count: `"N / M in Plex"` when `tmdbId` is set (N = members where `inPlex: true`, M = total `members.length`), `"N in Plex"` otherwise (N = total `members.length`)
- Member list wrapped in `<ScrollArea className="max-h-64">` — caps height for large collections (MCU, Disney, etc.) without blowing out the dialog. Add `ScrollArea` to the imports from `@/components/ui/scroll-area`.
- `<ul>` inside ScrollArea, each item: icon + label
  - Label: `{title}{year ? ` (${year})` : ""}`
  - Present (`inPlex: true`): `CheckCircle2` icon with `text-green-500`, normal text
  - Missing (`inPlex: false`): `XCircle` icon with `text-destructive`, label with `text-muted-foreground`
- No carousel, no thumbnails, no virtualization (text-only rows are cheap)

#### No other changes

No layout, spacing, or cosmetic changes outside the above.

---

## `app/api/tmdb/collection-images/route.ts` — fix member resolution

The editor image picker already fetches member images via this route. It currently resolves member TMDB IDs by joining `collectionMembers.memberTitle` against `posterMatches.title` (the same broken dir-name lookup). Remove the `posterMatches` join entirely.

Add `getCollectionDetails` to the existing `@/lib/tmdb` import. Remove the `posterMatches`, `and`, and `inArray` imports if no longer used elsewhere in the file.

Replace the current steps 2–3 with a two-path approach: **TMDB parts are the primary source whenever `tmdbId` is set; Plex member IDs are the fallback when there is no TMDB match.**

Change the `collectionRow` destructure from `const { folderId, tmdbId } = collectionRow` to `const tmdbId = collectionRow.tmdbId` — `folderId` is no longer used after this refactor.

```ts
// 2. Determine which member items to fetch images for
type MemberItem = { tmdbId: number; mediaType: string }
let itemsToFetch: MemberItem[] = []

if (tmdbId != null) {
  // TMDB matched — use full TMDB parts list (always movies)
  // Covers Scenario 1 (Plex+TMDB) and Scenario 3 (TMDB-only)
  try {
    const details = await getCollectionDetails(tmdbId, apiKey)
    itemsToFetch = details.parts.map((p) => ({ tmdbId: p.id, mediaType: "movie" }))
  } catch (err) {
    logger.warn({ msg: "collection_images_parts_fetch_failed", collectionId, err: err instanceof Error ? err.message : String(err) })
    // itemsToFetch remains [] — collection-level images still fetched
  }
} else {
  // Plex-only — fall back to stored memberTmdbId / memberMediaType
  const memberRows = db
    .select()
    .from(collectionMembers)
    .where(eq(collectionMembers.collectionId, collectionId))
    .all()
  itemsToFetch = memberRows
    .filter((r): r is typeof r & { memberTmdbId: number; memberMediaType: string } =>
      r.memberTmdbId !== null && r.memberMediaType !== null
    )
    .map((r) => ({ tmdbId: r.memberTmdbId, mediaType: r.memberMediaType }))
}
```

The `fetchMember` function signature becomes `({ tmdbId, mediaType }: { tmdbId: number; mediaType: string })`:
```ts
const url = `https://api.themoviedb.org/3/${mediaType}/${tmdbId}/images?api_key=${apiKey}${langParam}`
```
Update the `logger.debug` call to log `tmdbId` and `mediaType` instead of `memberTitle`.

The `Promise.all` becomes:
```ts
const [collectionResult, ...memberResults] = await Promise.all([
  fetchCollection(),
  ...itemsToFetch.map(fetchMember),
])
```
This matches the pattern in `tv-images/route.ts` (`Promise.all([fetchShow(), ...seasonNumbers.map(fetchSeason)])`).

`getCollectionDetails` already caches via `tmdbFetch`, so the call is cheap when TMDB has been queried recently.

---

## Files Changed

| File | Change |
|------|--------|
| `lib/schema.ts` | Add `memberTmdbId` column to `collectionMembers` |
| `drizzle/migrations/000N_<slug>.sql` | Add `member_tmdb_id INTEGER` and `member_media_type TEXT` columns |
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
| Collection has no TMDB match | Info: show Plex members, all `inPlex: true`, count "N in Plex"; editor: member images from Plex `memberTmdbId` |
| Collection has TMDB match but `getCollectionDetails` fails | Info: `logger.warn`, `tmdbDetails = null`, fall back to Plex-only members (name/overview from Plex); editor: `logger.warn`, `itemsToFetch = []`, collection-level images still fetched |
| Collection has no Plex members (TMDB-only, `plexRatingKey: null`) | Info: TMDB name/overview, members section shows all TMDB parts with ✗, count "0 / N in Plex"; editor: collection images + all TMDB parts fetched on demand |
| Plex+TMDB matched, Plex has partial members | Info: full TMDB parts list with ✓/✗; editor: full TMDB parts images (not limited to matched Plex members) |
| TMDB part has no `release_date` | `year: null`, sorted last |
| Plex member has no TMDB GUID in Plex | `memberTmdbId: null` stored; excluded from Plex-only image fallback |
| Plex member has no Plex `type` field | `memberMediaType: null` stored; excluded from Plex-only image fallback |
| `apiKey` missing or empty | `getCollectionDetails` not called; Plex-only path |
| Existing `collectionMembers` rows from before migration | `memberTmdbId` will be null; next sync/refresh rewrites them correctly |
