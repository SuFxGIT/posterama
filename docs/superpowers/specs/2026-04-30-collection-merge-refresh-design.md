# Collection Merge `refreshCardData` Fix — Design

**Date:** 2026-04-30

---

## Problem

After a collection **merge** (when a stale collection dir's files are moved into the canonical dir), the poster card in the grid never refreshes. `refreshFolderStats` fires (sidebar stats update) but `refreshCardData` does not (poster card stays stale).

Two code paths are affected in `lib/normalize.ts`, both inside the collection pass:

1. **Single-entry group merge** (~line 608): `group.length === 1`, canonical path already exists, files moved in, stale dir removed. `collectionMerged++` and `folderChanged = true` are set, but `refreshTitles.add(canonicalTitle)` is missing.

2. **Multi-entry group merge** (~line 701): `group.length > 1`, multiple DB rows share the same `ratingKey`, stale dirs merged into canonical. Same omission.

The **rename path** (~line 575) correctly calls `refreshTitles.add(canonicalTitle)` — the merge paths do not. This is an inconsistency.

---

## Fix

Add `refreshTitles.add(canonicalTitle)` immediately after `folderChanged = true` at both merge sites.

No other files change. The `refreshTitles` Set deduplicates, so calling `.add` multiple times in the multi-entry loop (one per stale row) produces a single `refreshCardData` call per canonical title.

---

## Affected Files

- Modify: `lib/normalize.ts` — two `refreshTitles.add(canonicalTitle)` additions
- Modify: `lib/__tests__/normalize.test.ts` — two new test cases

---

## Tests

Two new test cases in the existing `"normalizeFolders — collection-type folder"` describe block:

**Test 1 — single-entry merge (canonical path exists):**
- Folder: `type: "collection"`
- One `plexCollections` row with title `"Old MCU"`, `plexRatingKey: "rk1"`
- Plex returns canonical title `"Marvel Cinematic Universe"` for `rk1`
- `existsSync` returns `true` for both `currentPath` (`/media/collections/Old MCU`) and `canonicalPath` (`/media/collections/Marvel Cinematic Universe`) — triggers merge branch
- `readdirSync(currentPath)` returns `[]` (empty after move) — triggers rmSync / DB update
- Assert: `result.collectionMerged === 1`, `refreshCardData` called with `("cf1", "Marvel Cinematic Universe")`

**Test 2 — multi-entry merge (two DB rows same ratingKey):**
- Folder: `type: "collection"`
- Two `plexCollections` rows: `{ title: "MCU", plexRatingKey: "rk1" }` and `{ title: "MCU Films", plexRatingKey: "rk1" }` — same ratingKey, neither matches canonical
- Plex returns canonical title `"Marvel Cinematic Universe"` for `rk1`
- `existsSync` returns `true` for stale paths, `false` for canonical (triggers `mkdirSync`)
- `readdirSync` returns `[]` for each stale path
- Assert: `result.collectionMerged === 2`, `refreshCardData` called once with `("cf1", "Marvel Cinematic Universe")`

---

## Constraints

- Only the two `refreshTitles.add` lines are added — no other logic changes
- Both additions are gated inside the same `if (remaining.length === 0)` block as `collectionMerged++` — consistent with existing pattern
- `refreshTitles` is a `Set<string>` — multi-entry loop deduplicates naturally
