# Plex Collection Sync — Library Key Claiming

**Date:** 2026-04-27  
**Status:** Approved

---

## Problem

`plexCollectionSync` iterates every asset folder that has `plexLibraryKeys` set, regardless of `folder.type`. For each folder it finds Plex collections, creates a subdirectory per collection under `folder.path`, and upserts DB rows. This means a movie-type folder (e.g. `/assets/movies`) also gets collection directories created inside it (e.g. `/assets/movies/Marvel Collection/`), even if the user has created a dedicated collection-type folder for exactly that purpose.

---

## Goal

If a library key is assigned to at least one `collection`-type folder, skip that key when processing any non-collection folder. Movie/TV folders that have no corresponding collection-type folder for their keys retain the existing behavior (collections are created inside them as before).

---

## Scope

- One file: `lib/plex-collection-sync.ts`
- No schema changes, no API changes, no UI changes
- `plex-watcher.ts` is out of scope — it fetches recently-added media items, never creates collection dirs

---

## Design

### New Exported Helper — `getClaimedLibraryKeys`

Add alongside the existing `sanitizeDirName` and `replaceCollectionMembersInTx` exports at the top of `lib/plex-collection-sync.ts`. `parsePlexKeys` accepts `string | null`, so no null guard is needed here.

```ts
export function getClaimedLibraryKeys(
  folders: Array<{ type: string; plexLibraryKeys: string | null }>
): Set<string> {
  return new Set(
    folders
      .filter((f) => f.type === "collection")
      .flatMap((f) => parsePlexKeys(f.plexLibraryKeys))
  )
}
```

### Changes inside `plexCollectionSync`

**Change 1 — build claimed-key set:** immediately after the `folders` declaration and before the `PendingItem` type definition:

```ts
const claimedByCollectionFolder = getClaimedLibraryKeys(folders)
```

**Change 2 — per-key skip:** inside the `for (const key of libraryKeys)` loop (within the first `for (const folder of folders)` loop), immediately after the `if (libraryKeys.length === 0) continue` guard:

```ts
if (folder.type !== "collection" && claimedByCollectionFolder.has(key)) continue
```

Collection-type folders process all their assigned keys normally — the guard condition excludes them.

### Behavior by Combination

| Collection folder has key | Movie/TV folder has key | Result |
|---|---|---|
| No | Yes | Not claimed → movie/TV folder processes it (existing behavior) |
| Yes | No | Claimed; collection folder processes it |
| Yes | Yes | Claimed; movie/TV folder skips that key; collection folder processes it |
| Two collection folders, same key | No | Neither filtered; both process it independently |
| Two collection folders, same key | Yes | Movie/TV folder skips that key; both collection folders process it |

---

## Edge Cases

- **`parsePlexKeys` returns empty array:** already handled — `if (libraryKeys.length === 0) continue` fires before the key loop.
- **Stale cleanup:** `syncedFolders` tracks folders whose fetches fully succeeded. Skipped keys are never added to `pending`, so no stale rows are introduced. No change to the stale-cleanup loop.

---

## Files Changed

| File | Change |
|---|---|
| `lib/plex-collection-sync.ts` | Add exported `getClaimedLibraryKeys` helper; call it in `plexCollectionSync`; add per-key skip guard |

---

## Out of Scope

- `plex-watcher.ts` — no change
- `lib/schema.ts` — no change
- Any UI — no change
