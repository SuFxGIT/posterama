# Editor Image Sources: Collections + TV Seasons

**Date:** 2026-04-21
**Supersedes:** `2026-04-19-collection-member-images-design.md`, `2026-04-19-tv-season-images-design.md`

## Summary

Three new image source capabilities for the poster editor, plus season poster generation:

1. **Collection images** — when the editor opens for a Plex collection, fetch the collection's own TMDB images plus all matched member images.
2. **TV season images** — when the editor opens for a TV show, fetch the show's own TMDB images plus all season poster images.
3. **Season image filter toggle** — a toggle (like Textless) that filters the image picker to show only images relevant to the current context (show-level or a specific season).
4. **Season selector + season poster save** — a dropdown to switch between generating the show poster and any individual season poster; the save route extended to write the correct season filename.

---

## Shared foundation

### New file: `lib/tmdb-images.ts`

`TmdbImage` and its mapper are currently duplicated between `app/api/tmdb/images/route.ts` and `components/poster-editor-dialog.tsx`. Both new routes would add a third and fourth copy. Extract to a shared lib file imported by all routes and the dialog.

```ts
// lib/tmdb-images.ts

export type TmdbImage = {
  filePath: string
  isoLang: string | null
  aspectRatio: number
  width: number
  height: number
  voteAverage: number
  fileType?: string
  seasonNumber: number | null  // null = show/collection/movie-level; N = season N poster
}

export type TmdbImagesResponse = {
  posters: TmdbImage[]
  backdrops: TmdbImage[]
  logos: TmdbImage[]
}

/** Maps a raw TMDB image record. seasonNumber defaults to null. */
export function mapImage(
  r: Record<string, unknown>,
  seasonNumber: number | null = null
): TmdbImage {
  return {
    filePath: r.file_path as string,
    isoLang: (r.iso_639_1 as string | null) ?? null,
    aspectRatio: r.aspect_ratio as number,
    width: r.width as number,
    height: r.height as number,
    voteAverage: r.vote_average as number,
    fileType: r.file_type as string | undefined,
    seasonNumber,
  }
}

/** Returns a new array sorted by voteAverage descending. Does not mutate. */
export function sortByVoteDesc<T extends { voteAverage: number }>(images: T[]): T[] {
  return [...images].sort((a, b) => b.voteAverage - a.voteAverage)
}
```

**Migration:** remove the local `TmdbImage` type and `mapImage` function from `app/api/tmdb/images/route.ts` and `components/poster-editor-dialog.tsx`; import from `@/lib/tmdb-images` instead.

**Sort pattern (used by all three routes):** each logical group of images is independently sorted with `sortByVoteDesc`, then groups are concatenated in priority order (primary source first, secondary source second). There is no global re-sort across the combined list.

---

## Changes

### 1. `/api/tmdb/images` — sort fix + remove collection support

**File:** `app/api/tmdb/images/route.ts`

- Import `mapImage`, `sortByVoteDesc` from `@/lib/tmdb-images`. Remove the local definitions.
- Apply `sortByVoteDesc` to `posters`, `backdrops`, and `logos` before returning.
- Return **400** for `mediaType=collection` — superseded by the new dedicated endpoint.

---

### 2. New route `GET /api/tmdb/collection-images`

**File:** `app/api/tmdb/collection-images/route.ts`

**Query params:** `collectionId` (DB nanoid PK from `plexCollections`), `allLogoLangs` (bool string, optional)

**Logic:**
1. Look up `plexCollections` by `collectionId` — 404 if not found. Extract `folderId` and `tmdbId`.
2. Look up all `collectionMembers` rows for that `collectionId` → list of `memberTitle` strings.
3. For each `memberTitle`, look up `posterMatches` (same `folderId`) to get `tmdbId` + `mediaType`. Unmatched members are silently skipped.
4. Fire all TMDB image fetches in parallel via `Promise.all`:
   - Collection: `GET /3/collection/{tmdbId}/images` — **no language param** (the TMDB collection endpoint does not support `include_image_language`). Skipped entirely if `tmdbId` is null.
   - Each matched member: `GET /3/movie/{id}/images` or `GET /3/tv/{id}/images`, appending `&include_image_language=en,null` unless `allLogoLangs=true`.
   - Failed individual fetches are silently skipped (logged at debug with `{ msg: "collection_member_images_fetch_failed", collectionId, memberTitle, err }`).
5. Map all images with `mapImage(r, null)` (`seasonNumber` is always null for collection images).
6. Build response using `sortByVoteDesc` per group:
   - `posters`: `sortByVoteDesc(collectionPosters)` + `sortByVoteDesc(memberPosters)`
   - `backdrops`: `sortByVoteDesc(collectionBackdrops)` + `sortByVoteDesc(memberBackdrops)`
   - `logos`: `sortByVoteDesc(memberLogos)` only — the TMDB collection endpoint returns no `logos` array.
7. Return `TmdbImagesResponse`.

**Auth:** TMDB API key from settings (`getSettings().tmdbApiKey`) — return 503 if not configured.

---

### 3. New route `GET /api/tmdb/tv-images`

**File:** `app/api/tmdb/tv-images/route.ts`

**Query params:** `tmdbId` (required integer), `allLogoLangs` (bool string, optional)

**Logic:**
1. Parse and validate `tmdbId` — return 400 if missing or not a valid positive integer.
2. Query `mediaItems` where `tmdbId = tmdbId AND mediaType = 'tv'` to get the `seasons` JSON field. Parse into `{ season_number: number }[]`. If no row exists or `seasons` is null, treat season list as empty (season fetches are skipped, not an error).
3. Fire all TMDB image fetches in parallel via `Promise.all`:
   - Show: `GET /3/tv/{tmdbId}/images`, appending `&include_image_language=en,null` unless `allLogoLangs=true`.
   - Each season: `GET /3/tv/{tmdbId}/season/{season_number}/images` for every season in the list (including season 0). No language param — the season endpoint ignores it.
   - Failed individual season fetches are silently skipped (logged at debug with `{ msg: "tv_season_images_fetch_failed", tmdbId, seasonNumber, err }`).
4. Map images:
   - Show-level: `mapImage(r, null)` for posters, backdrops, logos.
   - Season N: `mapImage(r, n)` for that season's posters.
5. Build response using `sortByVoteDesc` per group:
   - `posters`: `sortByVoteDesc(showPosters)` + `sortByVoteDesc(allSeasonPosters)`
   - `backdrops`: `sortByVoteDesc(showBackdrops)` (no season backdrops)
   - `logos`: `sortByVoteDesc(showLogos)` (no season logos)
6. Return `TmdbImagesResponse`.

**Auth:** TMDB API key from settings (`getSettings().tmdbApiKey`) — return 503 if not configured.

**Note:** TMDB's `/3/tv/{id}/season/{n}/images` returns only `posters` — season images never contribute to `backdrops` or `logos`.

---

### 4. Info route — expose collection `id`

**File:** `app/api/asset-folders/[id]/posters/[title]/info/route.ts`

Add the DB `id` field to the `collection` object in the response:

```ts
collection: { id: string; tmdbId: number } | null
```

Update the `PosterInfoResponse` type in the dialog to match.

---

### 5. Dialog — types, three queries, unified `images`

**File:** `components/poster-editor-dialog.tsx`

**Types:** Remove local `TmdbImage` and `TmdbImagesResponse` definitions. Import both from `@/lib/tmdb-images`.

**Rename existing query output** to `rawImages` / `rawImagesLoading`. Narrow its `enabled` condition — movies are the only case that still use the `tmdb-images` route:

```ts
enabled: open && info?.match?.mediaType === "movie"
```

**Add `collection-images` query:**

```ts
const { data: collectionImages, isLoading: collectionImagesLoading } = useQuery<TmdbImagesResponse>({
  queryKey: ["collection-images", info?.collection?.id, allLanguagesLogos],
  queryFn: async () => {
    const params = new URLSearchParams({ collectionId: info!.collection!.id })
    if (allLanguagesLogos) params.set("allLogoLangs", "true")
    const res = await fetch(`/api/tmdb/collection-images?${params.toString()}`)
    if (!res.ok) throw new Error(`${res.status}`)
    return res.json() as Promise<TmdbImagesResponse>
  },
  enabled: open && !!info?.collection,
  staleTime: 30 * 60 * 1000,
})
```

**Add `tv-images` query:**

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

**Unify into `images` / `imagesLoading`:**

```ts
const images = info?.collection
  ? collectionImages
  : info?.match?.mediaType === "tv"
    ? tvImages
    : rawImages

const imagesLoading = info?.collection
  ? collectionImagesLoading
  : info?.match?.mediaType === "tv"
    ? tvImagesLoading
    : rawImagesLoading
```

---

### 6. Season selector dropdown

**File:** `components/poster-editor-dialog.tsx`

**Derived variable** (used by both the selector and the filter toggle — derive once):

```ts
const hasSeasonsForEditor =
  info?.match?.mediaType === "tv" && (info?.seasons.length ?? 0) > 0
```

A `Select` dropdown rendered above the image picker. **Only shown when `hasSeasonsForEditor`.**

**State:**

```ts
const [selectedSeasonNumber, setSelectedSeasonNumber] = React.useState<number | null>(null)
```

Reset to `null` when the dialog closes or `info` changes (new title opened).

**Items:**
- Value `"show"` → label `"Show poster"` (no status icon) — maps to `selectedSeasonNumber = null`
- For each season in `info.seasons` (in order): value `String(s.seasonNumber)`, label `s.name ?? \`Season ${s.seasonNumber}\``
  - `CheckCircle2` (green) if `s.hasPoster`
  - `XCircle` (destructive, muted text) if not — matching the info dialog style exactly

**Behaviour:**
- `selectedSeasonNumber` is passed as `seasonNumber` in the preview mutation body (already accepted by the existing preview route).
- When `selectedSeasonNumber` changes, clear the current preview (user re-triggers manually).

---

### 7. Season image filter toggle

**File:** `components/poster-editor-dialog.tsx`

**State:**

```ts
const [seasonImagesFilter, setSeasonImagesFilter] = React.useState(true)
```

Reset to `true` when the dialog closes.

**Visibility:** Rendered alongside the Textless toggle. Only shown when `hasSeasonsForEditor`.

**Label:** `"This season"` when `selectedSeasonNumber !== null`; `"Show only"` when `selectedSeasonNumber === null`. Uses a `Toggle` component matching the Textless toggle style.

**Filtering logic** — extend the existing `filteredImages` memo. Derive `isTv` at component level (stable reference, not inside the memo):

```ts
const isTv = info?.match?.mediaType === "tv"
```

```ts
const filteredImages = React.useMemo(() => {
  const base = imageTypeFilter === "posters"
    ? (images?.posters ?? [])
    : (images?.backdrops ?? [])

  const afterTextless = textlessFilter ? base.filter((i) => i.isoLang === null) : base

  if (!isTv || !seasonImagesFilter) return afterTextless

  return afterTextless.filter(
    (i) => i.seasonNumber === null || i.seasonNumber === selectedSeasonNumber
  )
}, [images, imageTypeFilter, textlessFilter, isTv, seasonImagesFilter, selectedSeasonNumber])
```

**Filter behaviour table:**

| `seasonImagesFilter` | `selectedSeasonNumber` | Images shown |
|---|---|---|
| `true` (default) | `null` (show poster) | Show-level only (`seasonNumber === null`) |
| `true` (default) | `N` | Show-level + season N |
| `false` | any | All (show + all seasons merged) |

---

### 8. Save route — season poster support

**File:** `app/api/asset-folders/[id]/editor/save/route.ts`

**Body schema change** — add optional `seasonNumber`:

```ts
const bodySchema = z.object({
  previewKey: z.string()
    .startsWith(PREVIEW_FILE_PREFIX)
    .refine((k) => !k.includes("/") && !k.includes("\\"), "No separators allowed"),
  title: z.string().min(1),
  seasonNumber: z.number().int().min(0).optional(),
})
```

**Destination filename:**
- `seasonNumber` absent → existing behaviour (find existing `poster.*` or default to `poster.png`)
- `seasonNumber` present → `Season${seasonNumber}.png` (always `.png`, matching the PNG preview)

**Cache bust:**
- `seasonNumber` absent → bust `thumbCachePath(id, decodedTitle)` (existing)
- `seasonNumber` present → bust `seasonThumbCachePath(id, decodedTitle, seasonNumber)` instead

**`seasonPosterStates` update:** After a successful season poster save, perform a targeted Drizzle upsert directly in the save route — no full media refresh (which would require a TMDB API call and re-scan):

```ts
import { seasonPosterStates } from "@/lib/schema"

db.insert(seasonPosterStates)
  .values({ folderId: id, dirTitle: decodedTitle, seasonNumber, hasPoster: true })
  .onConflictDoUpdate({
    target: [seasonPosterStates.folderId, seasonPosterStates.dirTitle, seasonPosterStates.seasonNumber],
    set: { hasPoster: true },
  })
  .run()
```

This is correct because saving a poster is the only state change — no TMDB data changes, no other season rows are affected.

**Logging:** Add `seasonNumber` field to `poster_saved` and `poster_save_failed` log entries when present.

**Dialog — save mutation:** When `selectedSeasonNumber !== null`, include `seasonNumber: selectedSeasonNumber` in the save mutation body.

---

## What does NOT change

- `allLanguagesLogos` toggle behaviour
- `imageTypeFilter` (Posters / Backdrops toggle) behaviour
- Preview route (already accepts and passes through `seasonNumber`)
- `poster-composite.ts` / `template-context.ts` (already handle `seasonNumber` fully — produces `seasonNumber`, `seasonName`, `seasonEpisodeCount`, `isSeason` template vars)
- `TmdbImagesResponse` envelope shape (`posters`, `backdrops`, `logos` arrays)
- Info route `seasons[]` field (already returns `{ seasonNumber, name, hasPoster }[]`)
- `mediaType` derivation logic in the dialog (still used for preview generation)
