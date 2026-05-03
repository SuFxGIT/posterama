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
2. Show the season dropdown whenever season files exist on disk OR the folder is a TV type (so users can add the first season)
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

```ts
// Disk scan — detect SeasonNN.* files not already in DB
const dbSeasonNumbers = new Set(seasonRows.map((r) => r.seasonNumber))
let diskSeasons: { seasonNumber: number; hasPoster: boolean }[] = []
try {
  const dirPath = join(folder.path, decodedTitle)
  const files = readdirSync(dirPath)
  diskSeasons = files
    .filter((f) => SEASON_FILE_RE.test(f))
    .map((f) => {
      const num = parseInt(f.replace(/^Season/i, ""), 10)
      return { seasonNumber: num, hasPoster: true }
    })
    .filter((s) => !isNaN(s.seasonNumber) && !dbSeasonNumbers.has(s.seasonNumber))
} catch {
  // dir vanished or unreadable — non-fatal
}
```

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
    hasPoster: s.hasPoster,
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

Note: We do NOT show the dropdown for an unmatched TV folder that has zero season files yet. The user can add any season via the toolbar or by uploading directly. This keeps the initial state clean — the dropdown only appears once at least one season is detected.

Only one call site: `components/poster-grid.tsx` (line ~368). Already has `folderType` in scope from its own props — add `folderType={folderType}` to the `<PosterEditorDialog>` JSX.

---

### 4. Season dropdown — gap filling and "Add" items

**File:** `components/poster-editor-dialog.tsx`

The dropdown currently renders `info.seasons` as `<SelectItem>` entries. Replace that rendering logic with a computed list that includes gaps and the next-season item.

**Compute the display list** (pure derived value, no state):

```ts
const seasonDisplayList = React.useMemo(() => {
  if (!hasSeasonsForEditor || !info) return []

  const existing = info.seasons // already sorted by seasonNumber asc
  const items: Array<
    | { type: "season"; seasonNumber: number; name: string | null; hasPoster: boolean; tmdbVerified: boolean }
    | { type: "add"; seasonNumber: number }
  > = []

  let prev = 0
  for (const s of existing) {
    // Fill gaps
    for (let gap = prev + 1; gap < s.seasonNumber; gap++) {
      items.push({ type: "add", seasonNumber: gap })
    }
    items.push({ type: "season", ...s })
    prev = s.seasonNumber
  }
  // Always add next season
  items.push({ type: "add", seasonNumber: prev + 1 })

  return items
}, [hasSeasonsForEditor, info])
```

**Render each item in the `<SelectContent>`:**

- `type: "season"` → normal `<SelectItem value={String(s.seasonNumber)}>` with season name or "Season N", and a TMDB badge if `s.tmdbVerified`
- `type: "add"` → `<SelectItem value={String(s.seasonNumber)}>` styled as dimmed: "Add Season N poster"

Selecting an "add" item sets `selectedSeasonNumber = N` just like an existing season — the upload card handles everything from there.

**TMDB badge:** A small inline indicator (e.g. `<Badge variant="secondary" className="ml-auto text-[10px]">TMDB</Badge>`) shown only when `tmdbVerified`. Keeps the existing seasons visually distinguishable from disk-only and gap slots.

---

### 5. `PosterInfoResponse` client type

**File:** `components/poster-editor-dialog.tsx`

Update the inline type:

```ts
seasons: { seasonNumber: number; name: string | null; hasPoster: boolean; tmdbVerified: boolean }[]
```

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
| Season file with non-integer number (e.g. `SeasonABC.jpg`) | `parseInt` returns `NaN` → filtered out |
| Season 0 (specials) on disk | Included normally. `prev` starts at `0`, loop fills `gap = prev+1 .. s.seasonNumber - 1`. For S0: loop runs `gap = 1..0 - 1` = no iterations → no gap before it. S0 appears as the first item. |
| Duplicate season number on disk and in DB | `!dbSeasonNumbers.has(s.seasonNumber)` filter deduplicates — DB row wins |
| Unmatched folder, no season files | `seasons = []` → `hasSeasonsForEditor = false` → no dropdown shown |
| TV folder with no `folderType` prop passed | Falls back to `match?.mediaType === "tv"` — existing behaviour preserved |
