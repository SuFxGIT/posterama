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

### Claimed Keys Pre-Filter

**Insertion point 1 — claimed-key set:** immediately after the `folders` declaration (the line `const folders = db.select()...filter(...)`) and before the `PendingItem` type and `pending` array. `parsePlexKeys` is safe to call without a null guard here because `folders` is already filtered to entries with truthy `plexLibraryKeys`:

```ts
const claimedByCollectionFolder = new Set<string>(
  folders
    .filter((f) => f.type === "collection")
    .flatMap((f) => parsePlexKeys(f.plexLibraryKeys))
)
```

**Insertion point 2 — per-key skip:** inside the `for (const key of libraryKeys)` loop within the fetch loop (the first `for (const folder of folders)` loop), immediately after the `if (libraryKeys.length === 0) continue` guard and before the existing `fetchPlexCollections` call:

```ts
for (const key of libraryKeys) {
  if (folder.type !== "collection" && claimedByCollectionFolder.has(key)) continue
  // ... existing fetch logic unchanged
}
```

Collection-type folders process all their assigned keys normally — no filtering applied to them.

### Behavior by Combination

| Collection folder has key | Movie/TV folder has key | Result |
|---|---|---|
| No | Yes | Not claimed → movie/TV folder processes it (existing behavior) |
| Yes | No | Claimed; collection folder processes it |
| Yes | Yes | Claimed; movie/TV folder skips it; collection folder processes it |
| Two collection folders, same key | No | Neither filtered; both process it (each creates dirs under their own `path`) |
| Two collection folders, same key | Yes | Movie/TV folder skips it; both collection folders process it |

The two-collection-folder case is intentional — a user who assigns the same library key to two collection-type folders expects both to receive collections.

---

## Edge Cases

- **Empty `parsePlexKeys` result:** unchanged — folders with no valid keys already skip via `if (libraryKeys.length === 0) continue`.
- **Stale cleanup:** `syncedFolders` only contains folders whose fetches fully succeeded. The stale-cleanup loop uses `syncedFolders` as-is — no change needed, because skipped keys are never added to `pending`, so no stale rows are created for them.

---

## Files Changed

| File | Change |
|---|---|
| `lib/plex-collection-sync.ts` | Export `getClaimedLibraryKeys` helper; use it to build the pre-filter set; add per-key skip inside fetch loop |

### Exported Helper

Extract the set-building logic as a named export so the upcoming normalize
collection-migration feature can reuse it without duplication:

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

Place it alongside the existing `sanitizeDirName` and `replaceCollectionMembersInTx` exports
at the top of the file. Inside `plexCollectionSync`, replace the inline set construction
with a call to this helper:

```ts
const claimedByCollectionFolder = getClaimedLibraryKeys(folders)
```

---

## Out of Scope

- `plex-watcher.ts` — no change
- `lib/schema.ts` — no change
- Any UI — no change
