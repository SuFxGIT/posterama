# Spec: normalize MERGE pass — move all files, not just poster

**Date:** 2026-04-13  
**Status:** Draft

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
staleFiles    = _partitionDirFiles(stalePath)
canonicalFiles = _partitionDirFiles(canonicalPath)

conflicting = (stale image stem exists in canonical imageStems)
           OR (stale other filename exists in canonical otherFiles)

if conflicting:
  conflicts++
  logger.info({ msg: "normalize_conflict", ... })
  continue

// Move all files
for each filename in stale (images + others):
  copyFileSync(stalePath/filename, canonicalPath/filename)
  unlinkSync(stalePath/filename)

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

New / updated tests in the "merge pass" describe block:

| Case | Expected |
|------|----------|
| Stale has `poster.jpg`, canonical has `poster.png` (same stem) | `conflicts++`, nothing moved |
| Stale has `Season01.jpg`, canonical has `Season01.webp` (same stem) | `conflicts++`, nothing moved |
| Stale has `poster.jpg` only; canonical has none | all files moved, `merged++` |
| Stale has `poster.jpg` + `Season01.webp`; canonical has none | both files moved, `merged++` |
| Stale has `meta.json`, canonical has `meta.yml` (different filenames) | no conflict, `meta.json` moved, `merged++` |
| Stale has `meta.json`, canonical has `meta.json` (same filename) | `conflicts++`, nothing moved |

Existing merge tests that used `POSTER_FILENAMES` mocks must be updated to use the new `readdirSync`-based partition instead of `existsSync` per-filename checks.
