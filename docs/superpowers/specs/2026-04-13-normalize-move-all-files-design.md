# Spec: normalize MERGE pass — move all files, not just poster

**Date:** 2026-04-13  
**Status:** ✅ Implemented

---

## Problem

The current MERGE pass moves only `poster.*` from the stale dir to the canonical dir. TV show folders also contain season artwork (`Season01.jpg`, `Season02.webp`, etc.). After the poster is moved those files remain, the stale dir is non-empty, and `normalize_stale_not_empty` fires every run without ever resolving.

---

## Solution

Replace the poster-only move logic in the MERGE pass with a general file-move that handles all files, using a consistent conflict detection rule:

- **Image files** (`.jpg`, `.jpeg`, `.png`, `.webp`) are compared extension-agnostic: `poster.jpg` vs `poster.png` → same stem `poster` → conflict.
- **Non-image files** are compared including extension: `meta.json` vs `meta.yml` → different filenames → not a conflict.
- If **any** file in the stale dir conflicts with a file in the canonical dir → skip the entire stale dir as `normalize_conflict`.
- If no conflicts → move every file from stale to canonical, then proceed to the existing empty-check / `rmdirSync` / DB-delete logic.

---

## New Helper: `_partitionDirFiles`

Carry the `/** Exported for testing only — prefixed to discourage external use. */` JSDoc comment used by all other `_`-prefixed helpers.

```ts
export function _partitionDirFiles(dirPath: string): {
  imageStems: Map<string, string>  // stem → filename (e.g. "poster" → "poster.jpg")
  otherFiles: Set<string>          // full filename (e.g. "meta.json")
}
```

- Reads direct-child **files only** (skips sub-directories) from `dirPath` using `readdirSync` with `{ withFileTypes: true }`.
- Partition rule: if `extname(filename).toLowerCase()` is in `{ .jpg, .jpeg, .png, .webp }` → image (store stem via `basename(filename, ext)`); otherwise → other.
- Exported for unit testing only (prefixed export pattern already established by `_isSafeToNormalize`, `_jaroWinkler`, `_normalizeTitle`).

---

## Updated MERGE pass logic

Replace the `canonicalHasPoster` / `stalePosterFilename` / `staleHasPoster` block with:

```
staleFiles     = _partitionDirFiles(stalePath)
canonicalFiles = _partitionDirFiles(canonicalPath)

conflicting = (any stale imageStems key exists in canonicalFiles.imageStems)
           OR (any stale otherFiles entry exists in canonicalFiles.otherFiles)

if conflicting:
  conflicts++
  logger.info({ msg: "normalize_conflict", ... })
  continue

// Move all files: iterate [...staleFiles.imageStems.values(), ...staleFiles.otherFiles]
for each filename in [...staleFiles.imageStems.values(), ...staleFiles.otherFiles]:
  copyFileSync(join(stalePath, filename), join(canonicalPath, filename))
  unlinkSync(join(stalePath, filename))

// (existing code unchanged from here)
remaining = readdirSync(stalePath)
if remaining.length > 0:
  logger.info({ msg: "normalize_stale_not_empty", ... })
  continue

rmdirSync(stalePath, { recursive: true })
db.delete posterMatches row
merged++
folderChanged = true
```

---

## Imports

- `extname`, `basename` are already available via Node `"path"` — `join` is already imported; add `extname` and `basename` to the existing import.
- Remove the `POSTER_FILENAMES` import from `normalize.ts` — it is no longer used after the MERGE pass rewrite. (`POSTER_FILENAMES` remains in `lib/posters.ts` for thumbnail/grid code.)
- No new external dependencies.

---

## What does NOT change

- The RENAME pass is unaffected — it renames the whole directory atomically via `renameSync`, so all files move with it.
- `POSTER_FILENAMES` in `lib/posters.ts` is unaffected — still used by thumbnail/grid logic.
- `NormalizeResult` type and all other counters are unaffected — `conflicts` and `merged` semantics are the same.
- The orphan-pruning checks (added in the previous feature) are unaffected and remain before this logic.

---

## Testing

All tests are in `lib/__tests__/normalize.test.ts`.

### `_partitionDirFiles` unit tests (new `describe` block)

| Case | Expected |
|------|----------|
| File `poster.jpg` | `imageStems = Map{ poster → "poster.jpg" }`, `otherFiles = Set{}` |
| File `Season01.webp` | `imageStems = Map{ Season01 → "Season01.webp" }`, `otherFiles = Set{}` |
| File `meta.json` | `imageStems = Map{}`, `otherFiles = Set{ "meta.json" }` |
| Mixed: `poster.jpg`, `Season01.webp`, `meta.json` | image map has both stems, other set has `meta.json` |
| Entry is a subdirectory (not a file) | ignored — not in either collection |
| Empty dir | `imageStems = Map{}`, `otherFiles = Set{}` |

### Merge pass integration tests (updated / new cases in existing describe block)

| Case | Expected |
|------|----------|
| Stale has `poster.jpg`, canonical has `poster.png` (same stem) | `conflicts++`, `copyFileSync` not called |
| Stale has `Season01.jpg`, canonical has `Season01.webp` (same stem) | `conflicts++`, `copyFileSync` not called |
| Stale has `meta.json`, canonical has `meta.json` (exact filename match) | `conflicts++`, `copyFileSync` not called |
| Stale has `meta.json`, canonical has `meta.yml` (different filename) | no conflict, `meta.json` moved, `merged++` |
| Stale has `poster.jpg` only, canonical has none | file moved, `merged++` |
| Stale has `poster.jpg` + `Season01.webp`, canonical has none | both files moved, `merged++` |
| Stale dir is empty (no files) | no conflict, move loop is no-op, `rmdirSync` called, `merged++` |
| Stale dir has only a subdirectory (no files) | `_partitionDirFiles` returns empty; subdir remains; `normalize_stale_not_empty` fired |

### Existing merge tests requiring updates

Three existing "merge pass" tests use `existsSync` mocks to simulate poster presence. After this change, `_partitionDirFiles` calls `readdirSync(dirPath, { withFileTypes: true })` instead of `existsSync` per-filename — those tests must be updated to mock `readdirSync` to return the appropriate `Dirent`-like entries rather than mocking `existsSync` per-filename:

1. `"moves poster from stale to canonical, deletes stale dir and DB row"` — mock `readdirSync` to return poster file as a `Dirent` entry for the stale dir; empty array for the post-move empty check.
2. `"counts conflict when both canonical and stale have poster"` — mock `readdirSync` to return matching image files in both dirs.
3. `"skips stale dir when files remain after removing poster"` — **delete this test**. Under the new logic `_partitionDirFiles` picks up all files and moves them, so `normalize_stale_not_empty` no longer fires for a plain lingering file. The scenario it tested cannot occur. Its intent is replaced by the new `"Stale dir has only a subdirectory"` integration test case (subdirectories are the only remaining cause of `normalize_stale_not_empty` in the MERGE pass).

The `vi.mock("@/lib/posters", ...)` mock in the test file is no longer needed and must be removed along with its import of `POSTER_FILENAMES`.
