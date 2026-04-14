# normalize MERGE pass — conflict quarantine design

**Date:** 2026-04-14
**Status:** Draft

---

## Problem

The current normalize MERGE pass stops and skips a stale directory when any file in it conflicts with a file in the canonical directory (same image stem, or same exact non-image filename). The stale dir remains on disk and the `conflicts` counter increments, but nothing is resolved. Users must manually inspect and clean up these dirs.

---

## Goal

When a conflict is detected:
- Move non-conflicting files from the stale dir to the canonical dir (same as the current no-conflict path).
- Move conflicting files from the stale dir to a **trash quarantine directory** under `/config/trash/<folderId>/<staleDirName>-<runId>/`. The canonical dir's copy is preserved; the stale dir's copy lands in the trash.
- Delete the now-empty stale dir and prune its DB row.
- Log the trash location so users can find rescued files.

The `conflicts` counter increments once per stale dir that had at least one conflicting file (unchanged semantics).

---

## Quarantine Path Structure

```
/config/trash/<assetFolderId>/<staleDirName>-<runId>/<filename>
```

Example:
```
/config/trash/AoiiC4ppaCp7zG1DdaiDE/Rebel Moon Part Two The Scargiver (2024)-V1StGXR8/poster.jpg
```

`runId` is a single `nanoid()` generated at the start of each `normalizeFolders()` call. All trash dirs produced by the same run share the same `runId`, making it easy to correlate quarantined files with log output. Using a per-run ID prevents path collisions if the same stale dir reappears across multiple runs.

The trash dir is configured via a new constant in `lib/constants.ts`:

```ts
export const TRASH_DIR = process.env.TRASH_PATH ?? "/config/trash"
```

The quarantine subdir is created with `mkdirSync(..., { recursive: true })` before the first conflicting file is moved into it. `nanoid` is already a project dependency — no new package needed.

---

## Algorithm Change

### Current MERGE pass per stale dir (simplified)

```
partition stale dir files
partition canonical dir files
if any conflict → log normalize_conflict, skip (continue)
for each non-conflicting file → copyFileSync to canonical, unlinkSync from stale
post-move readdirSync → if non-empty, log normalize_stale_not_empty, skip
rmdirSync stale, delete DB row, merged++
```

### New MERGE pass per stale dir

```
runId generated once at normalizeFolders() entry via nanoid()

...

partition stale dir files
partition canonical dir files

trashDestDir = join(TRASH_DIR, folder.id, `${staleDir}-${runId}`)
hadConflict = false

for each file in stale dir:
  if conflicts with canonical file:
    if (!hadConflict) mkdirSync(trashDestDir, { recursive: true })
    copyFileSync(stale/file, trashDestDir/file)
    unlinkSync(stale/file)
    hadConflict = true
  else:
    copyFileSync(stale/file, canonical/file)
    unlinkSync(stale/file)

if hadConflict:
  conflicts++
  logger.warn({ msg: "normalize_conflict", ..., trash: trashDestDir })

post-move readdirSync → if non-empty, log normalize_stale_not_empty, skip
rmdirSync stale, delete DB row, merged++
```

Key differences from current:
- The `hasConflict` pre-scan and early `continue` are **removed**.
- Files are handled individually: conflicting → trash, non-conflicting → canonical.
- `conflicts++` moves to **after** the file loop (was before it).
- `normalize_conflict` log level changes from `INFO` to `WARN` and gains a `trash` field.
- The `mkdirSync` for `trashDestDir` is called lazily (only before first conflicting file), avoiding empty trash dirs when no conflict occurs.
- Merging still happens even when `hadConflict` is true — the stale dir is always cleaned up.

**Implementation note — cross-device copy:** The trash dir lives under `/config` and the stale dir lives under the asset folder path (e.g. `/assets`). These are separate Docker volume mounts. Use `copyFileSync` + `unlinkSync` for all file moves in this pass — never `renameSync`, which fails with `EXDEV` across mount boundaries.

**Edge case — stale dir with subdirectories:** If the stale dir contains both files and subdirs, the per-file loop runs to completion (files moved to canonical or trash), then `readdirSync` detects the remaining subdirs and logs `normalize_stale_not_empty`. The stale dir is left on disk containing only subdirs; its files are already gone. This is the correct outcome — the WARN log records the trash path so quarantined files can be found, and the stale dir remains for manual subdir cleanup.

---

## Log Message Changes

| Before | After |
|--------|-------|
| `normalize_conflict` — level `INFO`, no `trash` field | `normalize_conflict` — level `WARN`, adds `trash: string` field with the full quarantine dir path |

`WARN` is appropriate because quarantined files are invisible to the app and require manual user review; this log is the only user-visible signal that files were diverted.

All other log messages are unchanged.

---

## File Map

| File | Change |
|------|--------|
| `lib/constants.ts` | Add `TRASH_DIR` export |
| `lib/normalize.ts` | Import `TRASH_DIR` and `nanoid`; generate `runId = nanoid()` at `normalizeFolders()` entry; replace `hasConflict` pre-scan + early continue with per-file conflict dispatch; add `trashDestDir` + `hadConflict`; move `conflicts++` and `normalize_conflict` log after the loop; update `NormalizeResult.conflicts` comment to `// stale dirs that had at least one conflict (files moved to trash; dir still merged)` |
| `lib/__tests__/normalize.test.ts` | Delete 4 tests; rewrite `"does NOT conflict…"`; add 4 new tests |

---

## Test Changes

File: `lib/__tests__/normalize.test.ts`

### Tests to delete
- `"counts conflict when both canonical and stale have poster"` — old semantics (early skip, nothing moved)
- `"counts conflict when stale has poster.jpg and canonical has poster.png (same stem, different ext)"`
- `"counts conflict when stale has Season01.jpg and canonical has Season01.webp (same stem)"`
- `"counts conflict when stale and canonical share an exact non-image filename"`

### Tests to rewrite
- `"does NOT conflict when stale has meta.json and canonical has meta.yml"` — already tests the no-conflict move path unchanged; keep but verify mock is still accurate after the loop restructure

### New tests to add

1. **`"trashes conflicting poster, moves non-conflicting Season01, merges stale dir"`** — stale has `poster.jpg` (conflict) + `Season01.webp` (no conflict). Expects: `copyFileSync` called with trash path for `poster.jpg`; `copyFileSync` called with canonical path for `Season01.webp`; `rmdirSync` called; `conflicts` = 1; `merged` = 1.

2. **`"trashes all files when all conflict, still merges stale dir"`** — stale has `poster.jpg` (conflict with canonical's `poster.jpg`). Expects: `copyFileSync` to trash, `rmdirSync` called; `conflicts` = 1; `merged` = 1.

3. **`"merges stale dir without conflict — no trash dir created"`** — stale has `poster.jpg`, canonical has no files. Expects: `copyFileSync` to canonical only (no trash path); `fs.mkdirSync` NOT called with a path containing `"trash"`; `rmdirSync` called; `conflicts` = 0; `merged` = 1.

4. **`"normalize_conflict log is WARN with trash field"`** — stale has conflicting `poster.jpg`. Expects: `vi.mocked(logger.warn)` called with `expect.objectContaining({ msg: "normalize_conflict", trash: expect.stringContaining("trash/") })`.

---

## Invariants Preserved

- The orphan-pruning early-exit (stale dir not on disk) is **before** the new logic — unchanged.
- The `_isSafeToNormalize` guard is still called before any file operations — unchanged.
- The `normalize_stale_not_empty` path (subdirectory survives after file moves) is still reachable — unchanged.
- Manual-source row preservation — unchanged.
- `merged++` increments for every successfully completed stale dir, including those that had conflicts — **new behaviour**.

---

## Out of Scope

- No UI to browse/clear the trash directory.
- No automatic trash expiry or rotation.
- No DB tracking of quarantined files.
