# Disk-Based Season Detection

**Date:** 2026-05-03  
**Status:** Ready

---

## Problem

The season dropdown in the poster editor only appears when `info.match.mediaType === "tv"` AND `info.seasons.length > 0`. Seasons come exclusively from `seasonPosterStates` DB rows, which are populated by TMDB sync.

This means:
- **Unmatched TV folders** (fan edits, foreign titles, manually created dirs) — no dropdown at all
- **Matched TV folders with extra seasons** not yet in TMDB (user adding S4 before TMDB has it) — the gap season is invisible, no way to upload a poster for it

The underlying data already exists on disk (`Season01.jpg`, `Season02.webp`, etc.) — it just isn't surfaced.

---

## Goal

1. For **all** TV-type folders (matched or not), derive season entries from disk alongside the DB
2. Show the season dropdown whenever at least one season file exists on disk (for unmatched folders) or in the DB (for matched folders)
3. Fill gaps in the sequence with "Add Season N" items in the dropdown
4. Always offer "Add Season N+1" at the bottom of the list
5. Mark TMDB-verified seasons with a badge in the dropdown

---

## Out of Scope

- Season poster state tracking for disk-only seasons (no new DB rows for unmatched seasons)
- Plex watcher or sync changes
- Any changes to the save route (already handles arbitrary `seasonNumber`)

---

## Design

### 1. `PosterInfoResponse` type — add `tmdbVerified` flag

The `seasons` array in the response gains a new boolean field:

```ts
seasons: { seasonNumber: number; name: string | null; hasPoster: boolean; tmdbVerified: boolean }[]
```

- `tmdbVerified: true` — season came from `seasonPosterStates` (TMDB-synced)
- `tmdbVerified: false` — season detected only from disk file, not in DB

Both the route and the client type (`PosterInfoResponse` in `poster-editor-dialog.tsx`) must be updated.

---

### 2. `/info` route — merge DB + disk

**File:** `app/api/asset-folders/[id]/posters/[title]/info/route.ts`

After the existing `seasonRows` query, add a disk scan:

```ts
import { readdirSync } from "fs"
import { SEASON_FILE_RE } from "@/lib/posters"
```

Also destructure `titleDir` from the existing `sanitized` result (it is already validated against path-traversal by `sanitizeTitlePath` — do not recompute with `join`):

```ts
const { decodedTitle, titleDir } = sanitized
```

```ts
// Disk scan — detect SeasonNN.* files not already in DB
const dbSeasonNumbers = new Set(seasonRows.map((r) => r.seasonNumber))
let diskSeasons: { seasonNumber: number }[] = []
try {
  const files = readdirSync(titleDir)
  for (const f of files) {
    if (!SEASON_FILE_RE.test(f)) continue
    const m = /^Season(\d+)\./i.exec(f)
    if (!m) continue
    const num = parseInt(m[1]!, 10)
    if (!isNaN(num) && !dbSeasonNumbers.has(num)) {
      diskSeasons.push({ seasonNumber: num })
      // Prevent a second file for the same season number (e.g. Season01.png after Season01.jpg)
      // from producing a duplicate diskSeasons entry.
      dbSeasonNumbers.add(num)
    }
  }
} catch {
  // dir vanished or unreadable — non-fatal
}
```

Note: extraction uses a dedicated capture group regex rather than relying on `parseInt`'s lenient parsing. `SEASON_FILE_RE` guards the filter; the capture group extracts the number precisely.

The `seasons` array in the response is then assembled by merging:

```ts
const seasons = [
  ...seasonRows.map((r) => ({
    seasonNumber: r.seasonNumber,
    name: seasonNameMap.get(r.seasonNumber) ?? null,
    hasPoster: r.hasPoster,
    tmdbVerified: true,
  })),
  ...diskSeasons.map((s) => ({
    seasonNumber: s.seasonNumber,
    name: null,
    hasPoster: true,  // only added when file exists on disk
    tmdbVerified: false,
  })),
].sort((a, b) => a.seasonNumber - b.seasonNumber)
```

---

### 3. `hasSeasonsForEditor` — relaxed condition

**File:** `components/poster-editor-dialog.tsx`

Current:
```ts
const hasSeasonsForEditor =
  info?.match?.mediaType === "tv" && (info?.seasons.length ?? 0) > 0
```

`PosterEditorDialog` currently takes `{ folderId, dirTitle }` only — it doesn't know `folderType`. The simplest fix: pass `folderType` as an optional prop.

**New prop:**
```ts
type PosterEditorDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  folderId: string
  dirTitle: string
  folderType?: "movie" | "tv" | "collection"  // new, optional
}
```

New condition:
```ts
const hasSeasonsForEditor =
  (info?.match?.mediaType === "tv" || folderType === "tv") &&
  (info?.seasons.length ?? 0) > 0
```

The dropdown only appears once `seasons.length > 0`. An unmatched TV folder with no season files yet shows no dropdown — upload the first season poster directly via the main upload card, then the dropdown appears on the next info fetch.

Only one call site: `components/poster-grid.tsx` (line ~368). Already has `folderType` in scope from its own props — add `folderType={folderType}` to the `<PosterEditorDialog>` JSX.

---

### 4. Season dropdown — gap filling and "Add" items

**File:** `components/poster-editor-dialog.tsx`

The dropdown currently renders `info.seasons` as `<SelectItem>` entries. Replace that rendering logic with a computed list that includes gaps and the next-season item.

**Compute the display list** (pure derived value, no state):

```ts
const seasonDisplayList = React.useMemo(() => {
  if (!hasSeasonsForEditor || !info) return []

  const existing = info.seasons // already sorted by seasonNumber asc from route
  const items: Array<
    | { type: "season"; seasonNumber: number; name: string | null; hasPoster: boolean; tmdbVerified: boolean }
    | { type: "add"; seasonNumber: number }
  > = []

  let prev = 0
  for (const s of existing) {
    // Fill gaps between prev+1 and s.seasonNumber-1
    for (let gap = prev + 1; gap < s.seasonNumber; gap++) {
      items.push({ type: "add", seasonNumber: gap })
    }
    items.push({ type: "season", ...s })
    prev = s.seasonNumber
  }
  // Always append next-season add item
  items.push({ type: "add", seasonNumber: prev + 1 })

  return items
}, [info, folderType])
```

Deps are `[info, folderType]` — the two reactive values `hasSeasonsForEditor` depends on. Avoids including a derived constant as a dep.

**Render inside the existing `<Select>` / `<SelectContent>`:**

The existing `<SelectItem value="show">Show poster</SelectItem>` at the top of the dropdown is **unchanged**. `seasonDisplayList` items are rendered after it:

- `type: "season"` → `<SelectItem value={String(s.seasonNumber)}>` — existing `CheckCircle2`/`XCircle` icon + season name or `"Season N"` + TMDB badge if `s.tmdbVerified`
- `type: "add"` → `<SelectItem value={String(s.seasonNumber)}>` — dimmed label `"Add Season N poster"`, no icon

Selecting any item (existing or "add") calls `setSelectedSeasonNumber(N)` — the upload card and save route handle everything from there unchanged.

**TMDB badge:** `<Badge variant="secondary" className="ml-auto text-[10px]">TMDB</Badge>` rendered inline after the season name, only when `tmdbVerified: true`.

**`isTv` variable** — currently `const isTv = info?.match?.mediaType === "tv"`. This gates `seasonImagesFilter` in `filteredImages`, which filters TMDB image results. For unmatched TV folders there are no TMDB images, so `isTv = false` there is correct and intentional — no change needed.

---

## Data Flow Summary

```
/info route
  └── seasonPosterStates rows  → tmdbVerified: true
  └── readdirSync(dirPath)     → filter SEASON_FILE_RE → tmdbVerified: false
  └── merge + sort → seasons[]

poster-editor-dialog
  └── hasSeasonsForEditor: (match.mediaType === "tv" || folderType === "tv") && seasons.length > 0
  └── seasonDisplayList: existing seasons + gap "Add" items + next "Add" item
  └── <Select> renders list with TMDB badges on verified items
  └── selecting any item (existing or "add") → setSelectedSeasonNumber(N)
  └── upload card + save route unchanged
```

---

## Files Changed

| File | Change |
|------|--------|
| `app/api/asset-folders/[id]/posters/[title]/info/route.ts` | Add disk scan, merge with DB, add `tmdbVerified` field |
| `components/poster-editor-dialog.tsx` | Add `folderType` prop, relax `hasSeasonsForEditor`, add `seasonDisplayList`, update dropdown render, update `PosterInfoResponse` type |
| `components/poster-grid.tsx` | Pass `folderType` to `PosterEditorDialog` |

---

## Edge Cases

| Case | Behaviour |
|------|-----------|
| Dir not readable (unmounted) | `readdirSync` throws → caught silently, disk seasons empty |
| `titleDir` does not exist (folder in DB but never created on disk) | `readdirSync` throws (ENOENT) → caught silently, disk seasons empty |
| Season file with non-integer number (e.g. `SeasonABC.jpg`) | Capture group matches digits only; `parseInt` returns `NaN` → filtered out |
| Multiple files for same season number (e.g. `Season01.jpg` + `Season01.png`) | `dbSeasonNumbers.add(num)` after first push ensures the second file is skipped |
| Subdirectory named `SeasonNN` (no extension) | `SEASON_FILE_RE` requires a `.` after the digits — bare directories are excluded |
| Season 0 (specials) on disk | Included normally. `prev` starts at `0`, loop fills `gap = prev+1 .. s.seasonNumber - 1`. For S0: loop runs `gap = 1..0 - 1` = no iterations → no gap before it. S0 appears as the first item. |
| Duplicate season number on disk and in DB | `!dbSeasonNumbers.has(s.seasonNumber)` filter deduplicates — DB row wins |
| DB row for season with `hasPoster: false` (TMDB knows about it, no file yet) | `dbSeasonNumbers.has(N)` is true → disk entry skipped. DB row kept with `hasPoster: false, tmdbVerified: true`. |
| Unmatched folder, no season files | `seasons = []` → `hasSeasonsForEditor = false` → no dropdown shown |
| TV folder with no `folderType` prop passed | Falls back to `match?.mediaType === "tv"` — existing behaviour preserved |
| `info` still loading (undefined) | `hasSeasonsForEditor = false` → dropdown hidden until data arrives |
