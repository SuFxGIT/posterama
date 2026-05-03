# Disk-Based Season Detection

**Date:** 2026-05-03  
**Status:** Ready

---

## Problem

The poster editor (`components/poster-editor-dialog.tsx`) shows a season dropdown that lets users select which season's poster to upload. The dropdown is gated on two conditions: the folder must be matched to a TV show in TMDB, and at least one season must exist in the `seasonPosterStates` DB table (which is populated only by TMDB sync).

This means:
- **Unmatched TV folders** (fan edits, foreign titles, manually created dirs) — no dropdown at all, no way to upload season posters
- **Matched TV folders with extra seasons** not yet in TMDB (e.g. user adding S4 before TMDB has it) — the gap season is invisible, no way to upload a poster for it

Season files already exist on disk (`Season01.jpg`, `Season02.webp`, etc.) — they just aren't surfaced in the editor.

---

## Goal

1. For **all** TV-type folders (matched or not), derive season entries from disk alongside the DB
2. Show the season dropdown for any TV-type folder, regardless of whether any season files already exist
3. Fill gaps in the sequence with "Add Season N" items in the dropdown, including one item after the last known season (e.g. if S1 and S2 exist, show "Add Season 3 poster")
4. Mark TMDB-verified seasons with a badge in the dropdown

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

**Step 1 — add imports at the top of the file:**

```ts
import { readdirSync } from "fs"
import { SEASON_FILE_RE } from "@/lib/posters"
```

**Step 2 — extend the existing `sanitized` destructure** (the line already exists; add `titleDir`):

```ts
// before:
const { decodedTitle } = sanitized
// after:
const { decodedTitle, titleDir } = sanitized
```

`titleDir` equals `join(folder.path, decodedTitle)` and is already path-traversal-safe. Do not recompute it with `join`.

**Step 3 — add the disk scan immediately after the existing `seasonRows` query:**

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

`SEASON_FILE_RE` is `/^Season\d+\./i` — it requires a `.` after the digits, so bare subdirectory names like `Season01` are not matched. The capture group regex `(/^Season(\d+)\./i)` extracts the digits precisely; `parseInt` is only called on the captured digit string.

**Step 4 — declare a `seasons` constant** above the existing `const response = { ... }` object, then reference it by name inside the response:

Replace the current inline `seasons: seasonRows.map(...)` expression in the response object with `seasons,` (shorthand property), and declare the new constant above:

```ts
const seasons = [
  ...seasonRows.map((r) => ({
    seasonNumber: r.seasonNumber,
    name: seasonNameMap.get(r.seasonNumber) ?? null,
    hasPoster: r.hasPoster,  // Drizzle integer(mode:"boolean") — already a JS boolean, no coercion needed
    tmdbVerified: true,
  })),
  ...diskSeasons.map((s) => ({
    seasonNumber: s.seasonNumber,
    name: null,        // no TMDB name for disk-only seasons
    hasPoster: true,   // entry only exists because the file was found on disk
    tmdbVerified: false,
  })),
].sort((a, b) => a.seasonNumber - b.seasonNumber)
```

Then inside `const response = { ... }`, change the `seasons:` line to:

```ts
seasons,
```

---

### 3. `hasSeasonsForEditor` — relaxed condition

**File:** `components/poster-editor-dialog.tsx`

`info` is the result of `useQuery<PosterInfoResponse>` — the parsed JSON from the `/info` route. It is `undefined` while loading and populated once the fetch resolves.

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
  !!info && (info.match?.mediaType === "tv" || folderType === "tv")
```

Removing the `seasons.length > 0` guard eliminates the chicken-and-egg problem: an unmatched TV folder with no season files yet had no dropdown, and without a dropdown there was no way to add the first season via the editor. With this change, the dropdown appears for any loaded TV-type folder. When `seasons` is empty, `seasonDisplayList` produces a single `{ type: "add", seasonNumber: 1 }` entry — "Add Season 1 poster" — which is exactly right.

Only one call site: `components/poster-grid.tsx` (line ~368). The `<PosterEditorDialog>` JSX there does not currently receive a `folderType` prop. `folderType` is already in scope (it's a prop of `PosterGrid`). Add `folderType={folderType}` to the `<PosterEditorDialog>` element.

---

### 4. Season dropdown — gap filling and "Add" items

**File:** `components/poster-editor-dialog.tsx`

**Step 1 — add `seasonDisplayList` memo** immediately after the existing `hasSeasonsForEditor` and `isTv` constants:

```ts
const seasonDisplayList = React.useMemo(() => {
  if (!hasSeasonsForEditor || !info) return []
  // Note: `!info` is logically redundant (hasSeasonsForEditor already guards !!info)
  // but required for TypeScript to narrow info from PosterInfoResponse | undefined
  // to PosterInfoResponse in the lines below.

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
  // Always append next-season add item after the last known season
  items.push({ type: "add", seasonNumber: prev + 1 })

  return items
}, [info, folderType])
```

Deps are `[info, folderType]` — the two values `hasSeasonsForEditor` depends on. `hasSeasonsForEditor` itself is a derived boolean; it must not be listed as a dep.

**Step 2 — replace the existing `info!.seasons.map(...)` block** inside `<SelectContent>` with `seasonDisplayList.map(...)`.

The existing `<SelectItem value="show">Show poster</SelectItem>` at the top of `<SelectContent>` is **unchanged** — keep it as-is above the new map.

Render each item as follows:

```tsx
{seasonDisplayList.map((s) =>
  s.type === "season" ? (
    <SelectItem key={s.seasonNumber} value={String(s.seasonNumber)}>
      <span className="flex items-center gap-1.5">
        {s.hasPoster ? (
          <CheckCircle2 className="size-3.5 text-green-500 shrink-0" />
        ) : (
          <XCircle className="size-3.5 text-destructive shrink-0" />
        )}
        {s.name ?? `Season ${s.seasonNumber}`}
        {s.tmdbVerified && (
          <Badge variant="secondary" className="ml-auto text-[10px]">TMDB</Badge>
        )}
      </span>
    </SelectItem>
  ) : (
    <SelectItem key={s.seasonNumber} value={String(s.seasonNumber)}>
      <span className="text-muted-foreground">
        Add Season {s.seasonNumber} poster
      </span>
    </SelectItem>
  )
)}
```

Selecting any item — whether `type: "season"` or `type: "add"` — calls `setSelectedSeasonNumber(Number(v))` via the existing `onValueChange` handler. No change to `onValueChange`.

**`isTv` variable** — currently `const isTv = info?.match?.mediaType === "tv"`. This gates `seasonImagesFilter` in `filteredImages`, which filters TMDB image results by season. For unmatched TV folders `isTv` will be `false`, which is correct — there are no TMDB images to filter. Do not change `isTv`.

---

## Data Flow Summary

```
/info route
  └── seasonPosterStates rows  → tmdbVerified: true
  └── readdirSync(titleDir)    → filter SEASON_FILE_RE → tmdbVerified: false
  └── merge + sort → seasons[]

poster-editor-dialog
  └── hasSeasonsForEditor: !!info && (match.mediaType === "tv" || folderType === "tv")
  └── seasonDisplayList: existing seasons + gap "Add" items + next "Add" item (minimum: "Add Season 1 poster")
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
| Season 0 (specials) on disk | Included normally — `prev` starts at `0` so no gap is inserted before it. S0 appears as the first item. |
| Duplicate season number on disk and in DB | `!dbSeasonNumbers.has(s.seasonNumber)` filter deduplicates — DB row wins |
| DB row for season with `hasPoster: false` (TMDB knows about it, no file yet) | `dbSeasonNumbers.has(N)` is true → disk entry skipped. DB row kept with `hasPoster: false, tmdbVerified: true`. |
| `hasPoster: false` icon after saving a season poster (DB-backed seasons) | `seasonPosterStates.hasPoster` is only updated by library sync, not by the save route. The XCircle icon stays until the next sync. This is a pre-existing limitation — out of scope. |
| Season files placed on disk while dialog cache is live | `staleTime: Infinity` means the info query does not refetch on dialog reopen if data is already cached. New disk files are only visible after the cache is invalidated (`saveMutation` calls `invalidateQueries` when `selectedSeasonNumber !== null`) or the page is refreshed. |
| Very large season number on disk (e.g. `Season9999.jpg`) | Gap-filling would generate up to 9998 "Add Season N" items in the dropdown. Users are not expected to create such files; no mitigation is needed for this self-hosted app. |
| Unmatched folder, no season files yet | `seasons = []` → `seasonDisplayList = [{ type: "add", seasonNumber: 1 }]` → dropdown shows "Add Season 1 poster" |
| TV folder with no `folderType` prop passed | Falls back to `match?.mediaType === "tv"` — existing behaviour preserved |
| `info` still loading (undefined) | `!!info` is `false` → `hasSeasonsForEditor = false` → dropdown hidden until data arrives |
