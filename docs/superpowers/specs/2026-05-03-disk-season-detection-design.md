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

The cases below are split into two groups. **Handled** cases are covered by the design code in the sections above — the plan writer must implement exactly that code and the case is automatically covered. **Accepted limitations** require no code change; they are documented so the plan writer does not add unasked-for mitigations.

### Handled — covered by the design code above

| Case | How it is handled |
|------|-------------------|
| Dir not readable (unmounted drive) | `try/catch` around `readdirSync` — throws silently, `diskSeasons` stays empty |
| `titleDir` does not exist (ENOENT — folder in DB but never created on disk) | Same `try/catch` — ENOENT is caught, `diskSeasons` stays empty |
| Season file with non-integer number (e.g. `SeasonABC.jpg`) | Capture group `/^Season(\d+)\./i` matches digits only; `parseInt` returns `NaN` → `!isNaN(num)` guard filters it out |
| Multiple files for the same season number (e.g. `Season01.jpg` + `Season01.png`) | `dbSeasonNumbers.add(num)` after the first push means the second file fails the `!dbSeasonNumbers.has(num)` check and is skipped |
| Subdirectory named `SeasonNN` with no extension | `SEASON_FILE_RE` is `/^Season\d+\./i` — requires a `.` after the digits, so bare directory names are excluded |
| Season 0 (specials) on disk | `prev` starts at `0`, so the gap-fill loop (`for gap = prev+1; gap < s.seasonNumber`) produces no items before S0. S0 appears as the first entry. |
| Season number present on disk and in DB (dedup) | `!dbSeasonNumbers.has(num)` — the disk entry is skipped entirely, the DB row wins |
| DB row for a season TMDB knows about but with no file yet (`hasPoster: false`) | `dbSeasonNumbers.has(N)` is `true` from the initial set population → disk entry skipped, DB row kept as-is with `hasPoster: false, tmdbVerified: true` |
| Unmatched TV folder with no season files yet | `seasons = []` from the route → `seasonDisplayList` loop exits immediately → the trailing `items.push({ type: "add", seasonNumber: 1 })` produces a single "Add Season 1 poster" entry |
| TV folder with no `folderType` prop passed (backward compat) | `hasSeasonsForEditor` uses `||` — if `folderType` is `undefined`, the check falls back to `info.match?.mediaType === "tv"`, preserving existing behaviour |
| `info` still loading (`undefined`) | `!!info` is `false` → `hasSeasonsForEditor = false` → the season dropdown is hidden until the fetch resolves |

### Accepted limitations — no code change needed

| Case | Why it is accepted |
|------|--------------------|
| `hasPoster: false` XCircle icon persists after saving a season poster (DB-backed seasons) | `seasonPosterStates.hasPoster` is only updated by library sync, not by the save route. The icon stays stale until the next sync. This is a pre-existing limitation shared by all save actions — out of scope. |
| New season files placed on disk while the dialog is already open / data is cached | `staleTime: Infinity` on the info query prevents automatic refetch. Files written externally (not through this dialog) are only visible after the existing `saveMutation` cache invalidation fires or the user refreshes the page. No change needed. |
| Very large season number on disk (e.g. `Season9999.jpg`) | Gap-filling generates up to N−1 "Add Season N" items. Self-hosted app; users are not expected to create such files. No mitigation is needed. |
