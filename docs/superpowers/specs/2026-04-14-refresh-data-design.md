# Refresh Data — Design Spec

**Date:** 2026-04-14  
**Status:** Approved

---

## Overview

Add a "Refresh Data" action to the `...` menu on every poster card. It re-scans disk, regenerates the cached thumbnail, upserts season poster state in a new DB table, and (for matched cards) re-fetches TMDB metadata — all without a full-page reload. The core logic lives in a shared `lib/media-refresh.ts` module consumed by the POST route now, and by the Info Modal and Poster Editor later.

---

## 1. New DB Table: `season_poster_states`

Add to `lib/schema.ts`:

```ts
export const seasonPosterStates = sqliteTable(
  "season_poster_states",
  {
    folderId:     text("folder_id").notNull(),
    dirTitle:     text("dir_title").notNull(),
    seasonNumber: integer("season_number").notNull(),
    hasPoster:    integer("has_poster", { mode: "boolean" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.folderId, t.dirTitle, t.seasonNumber] })]
)

export type SeasonPosterState = typeof seasonPosterStates.$inferSelect
```

**Season poster file detection regex:** `/^Season(\d+)\./i` matched against each filename in the title directory.

**Population logic:**
- **Matched TV:** after TMDB fetch, iterate `JSON.parse(details.seasons)` (the full TMDB season list) → for each `season_number`, `hasPoster = fileList.some(f => seasonRegex returns N)`. This produces rows with `hasPoster=false` for missing seasons, enabling future grid filter.
- **Unmatched or movie:** only insert rows where a `Season<N>.*` file actually exists (no TMDB data to infer expected seasons from).

Upsert pattern: within a single transaction, `DELETE FROM season_poster_states WHERE folder_id = ? AND dir_title = ?`, then `INSERT` the new batch (zero rows is valid — covers the ENOENT case where the dir is gone). This ensures stale season entries are fully removed when files disappear or season numbers change. Do **not** use `INSERT OR REPLACE` — it only removes exact PK conflicts and will leave rows for season numbers absent from the new batch.

---

## 2. `lib/media-refresh.ts` — Shared Function

**Return type:**

```ts
export type RefreshResult = {
  hasPoster: boolean
  modifiedAt: number     // mtime of poster file (or dir if no poster) — client uses for thumbUrl cache-busting
  displayTitle: string   // TMDB title if matched, folder-parsed title if not
  year: number | null
}
```

**`refreshCardData(folderId: string, title: string): Promise<RefreshResult>`**

Steps:

1. **Load folder** — `getAssetFolderById(folderId)`. Throw `Error("NOT_FOUND")` if missing.
2. **Sanitize path** — call `sanitizeTitlePath(title, folder.path)`. If not ok, throw `Object.assign(new Error("INVALID_PATH"), { status: result.status })` — preserves the `400` (bad decode / slash) vs `403` (path traversal) distinction for the route handler.
3. **Scan dir** — `readdirSync(titleDir, ...)`. If it throws `ENOENT` (title dir deleted since last sync), set `fileList = []`, `hasPoster = false`, `modifiedAt = 0`, then continue the normal flow (execute Steps 4–8 using the empty list — do not return early). This ensures the cached thumb is deleted and stale `season_poster_states` rows are purged. Otherwise detect poster file (first match in `POSTER_FILENAMES`) + `mtime`.
4. **Delete cached thumb** — `decodedTitle` comes from the `sanitizeTitlePath` result (Step 2). Compute `hash = sha256(decodedTitle).slice(0, 16)`, `cachePath = join(THUMBS_DIR, "${folderId}_${hash}.webp")`. If file exists, `unlinkSync(cachePath)`. Thumb route auto-regenerates on next request (its `sourceNewer` check causes a miss when cache is absent).
5. **Scan season posters** — apply `/^Season(\d+)\./i` to file list, collect `{ seasonNumber, hasPoster }` entries.
6. **Load match** — query `posterMatches` for `(folderId, title)`.
7. **TMDB re-fetch** (only if match row exists):
   - Call `getSettings()`. If it returns `null`, or if `settings.tmdbApiKey` is falsy, throw `TmdbConfigError`.
   - Call `getMovieDetails(tmdbId, apiKey)` or `getTvDetails(tmdbId, apiKey)` based on `mediaType`.
   - Upsert **only `mediaItems`** — never touch `posterMatches` (preserves `matchSource`/`matchedAt`).
8. **Upsert `season_poster_states`** — delete existing rows for `(folderId, title)` and insert new batch (see Section 1 logic).
9. **Build `displayTitle`/`year`** — from upserted `mediaItems` if matched; from `parseDirectoryTitle` otherwise.
10. **Return** `RefreshResult`.

**Errors propagate to the route handler** which maps them to HTTP status codes. `parseDirectoryTitle` returns a discriminated union — for `strategy === "search"` use `.title` and `.year`; for all other strategies ("none", "tmdb-id", "imdb-id") fall back to `dirTitle` as `displayTitle` and `null` as `year`.

---

## 3. Migration

Add `drizzle/migrations/0002_season_poster_states.sql`:

```sql
CREATE TABLE IF NOT EXISTS "season_poster_states" (
  "folder_id"     TEXT NOT NULL,
  "dir_title"     TEXT NOT NULL,
  "season_number" INTEGER NOT NULL,
  "has_poster"    INTEGER NOT NULL,
  PRIMARY KEY ("folder_id", "dir_title", "season_number")
);
```

---

## 4. API Route

**`POST /api/asset-folders/[id]/posters/[title]/refresh`**

File: `app/api/asset-folders/[id]/posters/[title]/refresh/route.ts`

- Decode `id` and `title` from params.
- Call `refreshCardData(id, decodedTitle)`.
- Return `200` with `RefreshResult` JSON on success.
- Map errors: `NOT_FOUND` → 404, `INVALID_PATH` → use `err.status` (400 or 403), `TmdbConfigError` → 422, `TmdbUpstreamError` → 502, other → 500.

---

## 5. Frontend Wiring

### `components/poster-card.tsx`
- Add `onRefreshData?: () => void` prop.
- Add "Refresh Data" `DropdownMenuItem` in the first `DropdownMenuGroup`, above the separator. Shown for all cards (unmatched still benefits from thumb regen + season scan).

### `components/poster-grid.tsx`
- Add `refreshMutation` using `useMutation`:
  ```ts
  mutationFn: async ({ title }: { title: string }) => {
    const res = await fetch(
      `/api/asset-folders/${folderId}/posters/${encodeURIComponent(title)}/refresh`,
      { method: "POST" }
    )
    if (!res.ok) throw new Error("Refresh failed")
    return (await res.json()) as RefreshResult
  }
  ```
- On success: patch the single `PosterItem` in the `["posters", folderId]` query cache in-place using `qc.setQueryData`, rebuilding `thumbUrl` from returned `modifiedAt`:
  ```ts
  thumbUrl: `/api/asset-folders/${folderId}/thumb/${encodeURIComponent(title)}?v=${result.modifiedAt}`
  ```
  Also update `hasPoster`, `displayTitle`, `year`, `modifiedAt`.
- Toast: `"Data refreshed"` on success, `"Refresh failed"` on error.
- Pass `onRefreshData={() => refreshMutation.mutate({ title: poster.dirTitle })}` to `PosterCard`.

---

## 6. File Map

| File | Change |
|------|--------|
| `lib/schema.ts` | Add `seasonPosterStates` table + `SeasonPosterState` type |
| `drizzle/migrations/0002_season_poster_states.sql` | New migration |
| `lib/media-refresh.ts` | New — `refreshCardData` + `RefreshResult` |
| `app/api/asset-folders/[id]/posters/[title]/refresh/route.ts` | New POST route |
| `components/poster-card.tsx` | Add `onRefreshData` prop + menu item |
| `components/poster-grid.tsx` | Add `refreshMutation`, in-place cache patch, wire prop |

---

## 7. Tests

New `lib/__tests__/media-refresh.test.ts` covering:

1. **Matched movie** — thumb deleted, `mediaItems` upserted, `posterMatches` NOT changed, correct `RefreshResult` returned.
2. **Matched TV with seasons** — `season_poster_states` rows match TMDB season list; `hasPoster` correct per file presence.
3. **Unmatched card** — no TMDB call, no `mediaItems` upsert; season rows only for files that exist.
4. **Missing poster file** — `hasPoster: false`, `modifiedAt` from dir mtime.
5. **Unknown folder** — throws `NOT_FOUND`.
6. **Path traversal in title** — throws `INVALID_PATH`.
