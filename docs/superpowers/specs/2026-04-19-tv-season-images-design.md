# TV Season Images, Season Selector & Season Poster Save

**Date:** 2026-04-19 (updated 2026-04-21)

## Summary

Three related features for the poster editor when working with TV shows:

1. **Season images** — fetch and display the show's TMDB images plus all season poster images in one merged list, via a new dedicated server-side endpoint.
2. **Season image filter toggle** — a toggle (like Textless) that defaults to "specific" mode, showing only images relevant to the currently selected context (show-level or the chosen season).
3. **Season selector + season poster save** — a dropdown to switch between generating the show poster and any individual season poster; the save route extended to write the correct season filename and bust the right cache.

---

## Changes

### 1. Extend `TmdbImage` type — add `seasonNumber` field

**Files:** `app/api/tmdb/tv-images/route.ts` (new), `components/poster-editor-dialog.tsx`

`TmdbImage` gains an optional field:
```ts
type TmdbImage = {
  filePath: string
  isoLang: string | null
  width: number
  height: number
  voteAverage: number
  seasonNumber: number | null   // null = show-level; N = season N poster
}
```

This is backward-compatible — the existing `/api/tmdb/images` and `/api/tmdb/collection-images` routes set `seasonNumber: null` for all images. The dialog's `TmdbImage` type is updated to match.

---

### 2. New route `GET /api/tmdb/tv-images`

**File:** `app/api/tmdb/tv-images/route.ts`

**Query params:** `tmdbId` (required integer), `allLogoLangs` (bool string, optional)

**Logic:**
1. Parse and validate `tmdbId` — return 400 if missing or not a valid integer.
2. Query `mediaItems` where `tmdbId = tmdbId AND mediaType = 'tv'` to get the `seasons` JSON field. Parse into `{ season_number: number }[]`. If no row exists or `seasons` is null, treat season list as empty (not an error — season fetches are skipped).
3. Fire all TMDB image fetches in parallel via `Promise.all`:
   - Show: `GET /3/tv/{tmdbId}/images?include_image_language=en,null` (drop lang filter if `allLogoLangs=true`)
   - Each season: `GET /3/tv/{tmdbId}/season/{season_number}/images` for every season in the parsed list (including season 0)
   - Failed individual season fetches are silently skipped (logged at debug with `{ msg: "tv_season_images_fetch_failed", tmdbId, seasonNumber, err }`)
4. Map and tag each image with `seasonNumber`:
   - Show-level posters/backdrops/logos → `seasonNumber: null`
   - Season N posters → `seasonNumber: N`
5. Build response:
   - `posters`: show-level posters (sorted desc by voteAverage) + all season posters (sorted desc by voteAverage), preserving order within each group
   - `backdrops`: show-level backdrops sorted desc (`seasonNumber: null` for all)
   - `logos`: show-level logos sorted desc (`seasonNumber: null` for all)
6. Return `TmdbImagesResponse`.

**Auth:** TMDB API key from settings — returns 503 if not configured.

**Note:** TMDB's `/3/tv/{id}/season/{n}/images` returns only `posters`. Season images never contribute to `backdrops` or `logos`.

---

### 3. Dialog — `tv-images` query, unified `images` variable

**File:** `components/poster-editor-dialog.tsx`

**Narrow the existing `tmdb-images` query:**
```ts
// After
enabled: open && info?.match?.mediaType === "movie"
```
Movies are the only case that still use the `tmdb-images` route.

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
const images = info?.match?.mediaType === "tv" ? tvImages : rawImages
const imagesLoading = info?.match?.mediaType === "tv" ? tvImagesLoading : rawImagesLoading
```
(rename current `images` / `imagesLoading` to `rawImages` / `rawImagesLoading`)

---

### 4. Season selector dropdown

**File:** `components/poster-editor-dialog.tsx`

A new `Select` dropdown rendered above the image picker, **only when `info?.match?.mediaType === "tv"` and `(info?.seasons.length ?? 0) > 0`**.

**State:**
```ts
const [selectedSeasonNumber, setSelectedSeasonNumber] = React.useState<number | null>(null)
```
Reset to `null` when the dialog closes or `info` changes (i.e. new title opened).

**Items:**
- Value `"show"` → label `"Show poster"` (no status icon)
- For each season in `info.seasons` (in order): value `String(s.seasonNumber)`, label `s.name ?? \`Season ${s.seasonNumber}\``, with a `CheckCircle2` (green) if `s.hasPoster` or `XCircle` (destructive, muted text) if not — matching the info dialog style exactly.

**Behaviour:**
- The selected value maps: `"show"` → `selectedSeasonNumber = null`, `"1"` → `selectedSeasonNumber = 1`, etc.
- `selectedSeasonNumber` is passed as `seasonNumber` in the preview mutation body (already accepted by the existing preview route).
- When `selectedSeasonNumber` changes, the current preview is cleared (no automatic re-render; user re-triggers preview manually).

---

### 5. Season image filter toggle

**File:** `components/poster-editor-dialog.tsx`

**State:**
```ts
const [seasonImagesFilter, setSeasonImagesFilter] = React.useState(true)
```
Reset to `true` when the dialog closes.

**Visibility:** Rendered alongside the existing Textless toggle. Visible only when `info?.match?.mediaType === "tv"` and `(info?.seasons.length ?? 0) > 0`.

**Label:** `"This season"` when a season is selected, `"Show only"` when no season is selected (i.e. show poster mode). Use a `Toggle` component matching the Textless toggle style.

**Filtering logic** — extend the existing `filteredImages` memo:
```ts
const filteredImages = React.useMemo(() => {
  const base = imageTypeFilter === "posters"
    ? (images?.posters ?? [])
    : (images?.backdrops ?? [])

  const afterTextless = textlessFilter ? base.filter((i) => i.isoLang === null) : base

  if (info?.match?.mediaType !== "tv" || !seasonImagesFilter) return afterTextless

  // "specific" filter: show-level images + images for the selected season (or show-only if null)
  return afterTextless.filter(
    (i) => i.seasonNumber === null || i.seasonNumber === selectedSeasonNumber
  )
}, [images, imageTypeFilter, textlessFilter, seasonImagesFilter, selectedSeasonNumber, info?.match?.mediaType])
```

**Filter behaviour table:**

| `seasonImagesFilter` | `selectedSeasonNumber` | Images shown |
|---|---|---|
| `true` (default) | `null` (show poster) | Show-level only (`seasonNumber === null`) |
| `true` (default) | `N` | Show-level + season N |
| `false` | any | All (show + all seasons merged) |

---

### 6. Extend save route — season poster support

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

**Destination filename logic:**
- If `seasonNumber` is undefined → current behaviour (find existing `poster.*` or default to `poster.png`).
- If `seasonNumber` is present → filename is `Season${seasonNumber}.png` (always `.png`, matching the extension of the PNG preview file).

**Cache bust logic:**
- If `seasonNumber` is undefined → bust `thumbCachePath(id, decodedTitle)` (existing behaviour).
- If `seasonNumber` is present → bust `seasonThumbCachePath(id, decodedTitle, seasonNumber)` instead.

**`seasonPosterStates` refresh:** After a successful season save, trigger a `mediaRefresh` for the folder so that `seasonPosterStates` is updated and the info dialog reflects the new `hasPoster: true`. Use the existing `triggerRefresh` / `refreshFolder` pattern already used elsewhere in the app — do not inline a DB write.

**Logging:**
- `poster_saved` → add `seasonNumber` field when present.
- `poster_save_failed` → add `seasonNumber` field when present.

**Dialog — save mutation update:**
The existing save mutation sends `{ previewKey, title }`. When `selectedSeasonNumber !== null`, also send `seasonNumber: selectedSeasonNumber`.

---

## What does NOT change

- `allLanguagesLogos` toggle behaviour
- `PosterInfoResponse` type (no new fields needed — `match.tmdbId` already carries the TV show's TMDB id and `seasons[]` is already present)
- Info route (no changes needed)
- Preview route (already accepts and passes through `seasonNumber`)
- `poster-composite.ts` / `template-context.ts` (already handle `seasonNumber` fully)
- Sort logic in `/api/tmdb/images` (already addressed in the collection spec)
- The `collection-images` query (gates on `info?.collection`, unaffected by TV changes)
