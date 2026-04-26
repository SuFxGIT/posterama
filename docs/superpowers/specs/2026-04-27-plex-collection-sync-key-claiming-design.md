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

Before Pass 1 begins, compute a `Set<string>` of every library key that appears in at least one `collection`-type folder:

```ts
const claimedByCollectionFolder = new Set<string>(
  db.select().from(assetFolders).all()
    .filter((f) => f.type === "collection" && f.plexLibraryKeys)
    .flatMap((f) => parsePlexKeys(f.plexLibraryKeys))
)
```

In Pass 1, when iterating a non-collection folder's keys, skip any key present in the claimed set:

```ts
for (const key of libraryKeys) {
  if (folder.type !== "collection" && claimedByCollectionFolder.has(key)) continue
  // ... existing fetch logic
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
- **Stale cleanup (Pass 3):** `syncedFolders` only contains folders whose fetches fully succeeded. The stale-cleanup loop uses `syncedFolders` as-is — no change needed, because skipped keys are simply never added to `pending`, so no stale rows are created for them.
- **DB query cost:** the pre-filter query runs once at the top of `plexCollectionSync`, before any async Plex calls. It's a full in-memory scan of `assetFolders` (typically < 50 rows) — negligible.

---

## Files Changed

| File | Change |
|---|---|
| `lib/plex-collection-sync.ts` | Add claimed-key pre-filter; add per-key skip inside Pass 1 loop |

---

## Out of Scope

- `plex-watcher.ts` — no change
- `lib/schema.ts` — no change
- Any UI — no change
