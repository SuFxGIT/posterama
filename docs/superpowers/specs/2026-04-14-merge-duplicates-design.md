# Merge Duplicates — Design Spec

**Date:** 2026-04-14  
**Base SHA:** b05948d

---

## Problem

The normalize MERGE pass skips dirs where safety guards fire (year mismatch, title mismatch, not in Plex). These remain as duplicate `posterMatches` rows for the same `tmdbId`. Users have no way to manually resolve them from the UI.

---

## Goal

Add a "Merge Duplicates" action to the poster card `...` menu. It opens a dialog showing all dirs sharing the same `tmdbId`, lets the user confirm the target and conflict resolution strategy, then merges all stale dirs into the target.

---

## Scope

- No new DB tables or schema migrations required
- No new background tasks or scheduled jobs
- Trash logic is identical to normalize (reuse extracted helper)
- `normalizeFolders` behavior is unchanged

---

## 1. Shared Helper — `_mergeStaleDir`

Extract the existing per-file dispatch loop from `normalizeFolders` into an exported helper in `lib/normalize.ts`:

```ts
export function _mergeStaleDir(
  stalePath: string,
  canonicalPath: string,
  trashDestDir: string,
  conflictWinner: "target" | "source",
): { hadConflict: boolean }
```

### Semantics

| `conflictWinner` | Behavior on conflict |
|---|---|
| `"target"` | Stale conflicting file → trash. Canonical file kept. (Current normalize behavior.) |
| `"source"` | Canonical conflicting file → trash first, then stale file copies to canonical and is deleted from the stale dir. Stale file wins. |

### Non-conflicting files
Always copy from stale → canonical regardless of `conflictWinner`. Unchanged from current logic.

### `normalizeFolders` callsite

Calls `_mergeStaleDir(stalePath, canonicalPath, trashDestDir, "target")`. The `runId` is used externally to construct `trashDestDir` before calling — no change to that contract.

### `trashDestDir` construction (caller's responsibility)

```ts
const trashDestDir = join(TRASH_DIR, folderId, `${staleDir}-${runId}`)
```

This is constructed by the caller (both `normalizeFolders` and the merge API route) before calling `_mergeStaleDir`.

---

## 2. `PosterItem` — New Fields

Add to `lib/posters.ts`:

```ts
tmdbId: number | null     // null when unmatched
isDuplicate: boolean      // true when another dir in this folder shares this tmdbId
```

Populated in `GET /api/asset-folders/[id]/posters`:
- `tmdbId`: add `tmdbId: posterMatches.tmdbId` to the existing select query (currently only selects `dirTitle`, `mediaTitle`, `year`). Unmatched posters (not in `matchRows`) get `tmdbId: null`.
- `isDuplicate`: second pass — build a `Set` of `tmdbId`s that appear more than once among rows, set flag per item

---

## 3. GET `/api/asset-folders/[id]/matches/[tmdbId]/duplicates`

Returns the full picture for the dialog.

**Response type:**
```ts
{
  dirs: Array<{
    title: string
    matchSource: "plex" | "tmdb-id" | "imdb-id" | "search" | "manual"
    matchedAt: number
    fileCount: number   // count of files directly inside the dir (no recursion)
  }>
  plexCanonical: string | null  // title of dir with matchSource === "plex", or null if none / multiple
}
```

**`plexCanonical` rules:**
- Exactly one dir has `matchSource === "plex"` → `plexCanonical = that dir's title`
- Zero or 2+ dirs have `matchSource === "plex"` → `plexCanonical = null`

**`fileCount`:** `readdirSync(dirPath, { withFileTypes: true }).filter(e => e.isFile()).length`

---

## 4. POST `/api/asset-folders/[id]/matches/[tmdbId]/merge`

**Request body:**
```ts
{
  targetDir: string
  conflictWinner: "target" | "source"
}
```

**Validation:** zod — `targetDir` non-empty string, `conflictWinner` enum.

**Algorithm:**
1. Fetch all `posterMatches` rows for `(folderId, tmdbId)` 
2. Verify `targetDir` is one of those rows' titles
3. `const runId = nanoid()`
4. For each non-target dir (`staleDir`):
   - Skip (with log) if `stalePath` doesn't exist on disk
   - `const trashDestDir = join(TRASH_DIR, folderId, \`${staleDir}-${runId}\`)`
   - Call `_mergeStaleDir(stalePath, canonicalPath, trashDestDir, conflictWinner)`
   - Check `readdirSync(stalePath)` — if empty, `rmdirSync(stalePath, { recursive: true })` + delete DB row
   - If not empty: log `merge_stale_not_empty`, leave dir on disk (don't delete DB row)
5. `refreshFolderStats(folderId)`
6. Return `{ merged: number, conflicts: number }`

**Error responses:**
- 400 if `targetDir` not in duplicate group
- 404 if folder not found
- 500 on disk error (caught per stale dir)

---

## 5. `MergeDuplicatesDialog` Component

**File:** `components/merge-duplicates-dialog.tsx`

**Props:**
```ts
{
  open: boolean
  onOpenChange: (open: boolean) => void
  folderId: string
  tmdbId: number
  dirTitle: string     // the card that was clicked — used as default targetDir hint
}
```

**States:**
1. **Loading** — spinner while GET duplicates fetches
2. **Error** — "Failed to load duplicates" with retry
3. **Ready** — main dialog UI

**Dialog layout:**

```
Title: "Merge Duplicates"
Description: "All directories will be merged into the target. Non-target files 
              move to the target folder. Conflicting files go to trash."

── Target folder ──────────────────────────────────────
  [●] Archer 2009 (2009)  🔵 Plex  [Recommended]
  [ ] Archer (2009)

── If conflict, keep files from ───────────────────────
  [●] Target folder  (default)
  [ ] Source folder

──────────────────────────────────────────────────────
  [Cancel]                              [Merge]
```

**Target selection logic:**
- If `plexCanonical !== null`: auto-select it; shown first with Plex badge + "Recommended" chip; radio is still user-editable
- If `plexCanonical === null`: plain radio list, no auto-selection; user must pick before Merge is enabled
- `fileCount` shown as secondary text on each radio option: `"3 files"`

**Conflict section:**
- Always shown (even if some dirs are empty) — user may not know which files exist
- Default: `"target"` (canonical wins — consistent with normalize behavior)

**On confirm:**
- POST merge
- On success: `toast.success(\`Merged \${result.merged} dir(s)\`)` + `qc.invalidateQueries(["posters", folderId])`
- On error: `toast.error("Merge failed")`

---

## 6. `PosterCard` Changes

Add to `PosterCardProps`:
```ts
isDuplicate?: boolean
onMergeDuplicates?: () => void
```

Add menu item in the `DropdownMenuGroup` above the separator:
```tsx
{isDuplicate && (
  <DropdownMenuItem onSelect={onMergeDuplicates}>
    <GitMerge />
    Merge Duplicates
  </DropdownMenuItem>
)}
```

Icon: `GitMerge` from `lucide-react`.

---

## 7. `PosterGrid` Changes

- Import `MergeDuplicatesDialog`
- Add state: `const [mergeDuplicatesTitle, setMergeDuplicatesTitle] = React.useState<string | null>(null)`
- Derive `mergeTmdbId` from current posters: `posters.find(p => p.dirTitle === mergeDuplicatesTitle)?.tmdbId ?? null`
- Pass `isDuplicate={poster.isDuplicate}` and `onMergeDuplicates={() => setMergeDuplicatesTitle(poster.dirTitle)}` to each `PosterCard`
- Render `<MergeDuplicatesDialog open={...} onOpenChange={...} folderId={folderId} tmdbId={mergeTmdbId} dirTitle={mergeDuplicatesTitle} />` — only mount when `mergeTmdbId !== null`

---

## 8. Tests

**`lib/__tests__/normalize.test.ts`** — new `_mergeStaleDir` describe block:

1. `"copies non-conflicting file to canonical"` — stale has `poster.jpg`, canonical empty → `copyFileSync` to canonical, no trash dir created
2. `"trashes stale conflicting file when conflictWinner=target"` — both have `poster.jpg` → stale goes to trash, canonical untouched
3. `"trashes canonical conflicting file and copies stale when conflictWinner=source"` — both have `poster.jpg` → canonical copy to trash first, then stale copies to canonical, stale file deleted from stale dir
4. `"returns hadConflict=false when no conflicts"` — stale has `poster.jpg`, canonical empty
5. `"returns hadConflict=true when conflict exists"` — both have `poster.jpg`
6. `"trashes stale non-image conflicting file when conflictWinner=target"` — stale has `meta.json`, canonical also has `meta.json` → `meta.json` goes to trash, `hadConflict=true`

---

## File Map

| File | Change |
|------|--------|
| `lib/normalize.ts` | Extract `_mergeStaleDir`; update `normalizeFolders` to call it |
| `lib/posters.ts` | Add `tmdbId`, `isDuplicate` to `PosterItem` |
| `app/api/asset-folders/[id]/posters/route.ts` | Populate `tmdbId` + `isDuplicate` |
| `app/api/asset-folders/[id]/matches/[tmdbId]/duplicates/route.ts` | New GET route |
| `app/api/asset-folders/[id]/matches/[tmdbId]/merge/route.ts` | New POST route |
| `components/merge-duplicates-dialog.tsx` | New component |
| `components/poster-card.tsx` | Add `isDuplicate` prop + `GitMerge` menu item |
| `components/poster-grid.tsx` | Wire up `MergeDuplicatesDialog` |
| `lib/__tests__/normalize.test.ts` | `_mergeStaleDir` tests |

---

## Non-goals

- No "duplicates" filter on the toolbar (derivable from `isDuplicate` on cards, but out of scope)
- No undo / restore from trash UI
- No bulk merge (per-card only)
