# Plex Recently Added — Overseerr-Inspired Improvements — Design Spec

## Goal

Improve the `plexRecentlyAddedSync` task with three targeted fixes drawn from Overseerr's approach:

1. **Server-side timestamp filtering** — push the `addedAt` cutoff into the Plex query instead of filtering client-side, reducing pages fetched on large libraries.
2. **10-minute boundary buffer** — subtract 600 seconds from `lastRunAt` before querying, so items added near the previous run's cutoff edge are never silently missed.
3. **Correct TV episode handling with deduplication** — use `type=2` (episodes) to get file paths for TV libraries, then derive the show folder name and deduplicate episodes before processing.

---

## Current Behaviour

```
fetchRecentlyAdded(plexUrl, token, key, sinceSeconds)
  → GET /library/sections/{key}/recentlyAdded   (paginated, 200/page)
  → client walks pages until item.addedAt <= sinceSeconds (cutoff)
  → dirName = basename(dirname(file))            (works for movies; broken for TV)
  → no deduplication
```

**Problems:**
- `/recentlyAdded` returns episodes for TV sections — `basename(dirname(file))` yields the season folder (`Season 1`), not the show folder (`Breaking Bad (2008)`).
- No timestamp buffer — items added between the previous run completing and `lastRunAt` being written can fall below the cutoff and be missed.
- Client-side cutoff requires paging through all recent items even when only a few match; Plex can do this filter itself.

---

## Changes

### `lib/plex.ts` — `fetchRecentlyAdded`

**Endpoint:**
```
GET /library/sections/{key}/all
  ?type={type}
  &sort=addedAt:desc
  &addedAt>>={sinceSeconds}
  &includeGuids=1
  &X-Plex-Container-Start={offset}
  &X-Plex-Container-Size=200
```

`type` values: `1` for movies, `2` for TV episodes.

> **Note:** `addedAt>>=` must be appended as a raw string to the URL — not via `URLSearchParams` which would percent-encode `>>=` and break the Plex filter syntax.

**Signature change:**
```ts
// Before
fetchRecentlyAdded(baseUrl, token, libraryKey, sinceSeconds)

// After
fetchRecentlyAdded(baseUrl, token, libraryKey, sinceSeconds, folderType: "movie" | "tv")
```

**`folderType` → Plex `type` mapping (inside `fetchRecentlyAdded`):**
```ts
const plexType = folderType === "movie" ? 1 : 2
// Used as: ?type={plexType} in the URL
```

**`dirName` derivation:**
- Movies (`type=1`): `basename(dirname(file))` — parent folder of the file, unchanged.
- TV episodes (`type=2`): `basename(dirname(dirname(file)))` — grandparent folder = show folder (e.g. `Breaking Bad (2008)`).

**Deduplication (TV only):**
After collecting all items, deduplicate by `dirName` using a `Set` before returning. Since Plex returns results `addedAt:desc`, the first occurrence of each show is the most recently added episode — subsequent episodes from the same show are dropped. Movies are naturally unique per directory.

```ts
// Applied after the paging loop, for TV only (folderType === "tv")
const seen = new Set<string>()
const deduped = items.filter((item) => {
  if (seen.has(item.dirName)) return false
  seen.add(item.dirName)
  return true
})
return deduped
```

**`PlexMetadata` type:** no new fields needed — `file` path is present on both `type=1` and `type=2` items.

**Paging:** Remove the `doneEarly` variable and the `if (item.addedAt <= sinceSeconds)` early-exit check — since Plex filters server-side, all returned items are guaranteed to satisfy `addedAt >= sinceSeconds`. The page-exhaustion check (`metadata.length < PAGE_SIZE`) is sufficient to terminate paging.

**Error handling:** unchanged — per-key `try/catch` in the watcher absorbs fetch failures and logs a warning.

---

### `lib/plex-watcher.ts` — boundary buffer + folderType threading

**`sinceSeconds` calculation:**
```ts
// Before
const sinceSeconds = taskRow?.lastRunAt
  ? Math.floor(taskRow.lastRunAt / 1000)
  : Math.floor(Date.now() / 1000) - 86400

// After
const sinceSeconds = taskRow?.lastRunAt
  ? Math.floor(taskRow.lastRunAt / 1000) - 600   // lastRunAt is ms; convert to sec, subtract 10-min buffer
  : Math.floor(Date.now() / 1000) - 86400         // first run: last 24h
```

**`fetchRecentlyAdded` call site:**
```ts
// Before
const items = await fetchRecentlyAdded(plexUrl, plexToken, key, sinceSeconds)

// After
const items = await fetchRecentlyAdded(plexUrl, plexToken, key, sinceSeconds, folder.type)
```

No other changes to the watcher logic — operation order, skip-manual-match check, mkdir, TMDB lookup, and upsert are all unchanged.

---

## Files Changed

| File | Change |
|------|--------|
| `lib/plex.ts` | Update `fetchRecentlyAdded`: new endpoint, `folderType` param, TV episode `dirName` derivation, deduplication |
| `lib/plex-watcher.ts` | Add 10-min buffer to `sinceSeconds`; pass `folder.type` to `fetchRecentlyAdded` |

No schema changes. No new DB tables. No API route changes. No UI changes.

---

## Edge Cases

| Case | Behaviour |
|------|-----------|
| First run (no `lastRunAt`) | Falls back to last 24 hours — unchanged |
| TV episode with no file path | `if (!file) continue` — skipped, same as today |
| Movie file at library root (no title subfolder) | `basename(dirname(file))` returns the library root folder name — same limitation as today, not introduced by this change |
| Multiple episodes from same show in one run | Deduplicated by `dirName`; first (newest) wins |
| TV episode in non-standard path (no show parent folder) | `basename(dirname(dirname(file)))` returns whatever is at the grandparent level — same category of limitation as the movie root case; not introduced by this change |
| No items match the timestamp filter | Plex returns an empty `Metadata` array; `metadata.length < PAGE_SIZE` is satisfied immediately and paging exits cleanly |
| `addedAt>>=` URL encoding | Appended as raw string to avoid `%3E%3E%3D` encoding that breaks Plex filter |
| Folder already exists (`EEXIST`) | `mkdir` no-op — unchanged |
| Manually matched title | Skip check uses `dirName` (show folder name) — unchanged |
