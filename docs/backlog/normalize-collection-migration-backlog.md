# Normalize — Cross-Folder Collection Migration — Backlog

Discussed 2026-04-27. Resume with the brainstorming skill when ready to implement.

## Feature

Add a new pass to `normalizeFolders` that detects collection directories sitting
inside movie/TV-type folders and moves them into a dedicated collection-type folder
when one exists with the same Plex library key assigned.

## Context

- `plexCollectionSync` key-claiming (2026-04-27 spec) prevents *new* collection dirs
  from being created inside movie/TV folders once a collection-type folder claims a key.
- But collection dirs created *before* that feature was added will remain in place.
- This pass would retroactively migrate them.

## Known Design Points

- **Trigger:** normalize task, new pass (automatic, not user-initiated).
- **Detection:** a dir inside a movie/TV folder has a matching row in `plexCollections`
  for that folder.
- **Destination:** the collection-type folder that claims the same library key.
- **Conflict handling:** if a dir with the same name already exists in the destination,
  needs a defined strategy (merge using existing `moveFilesIntoDir`, or skip+warn).
- **DB update:** `plexCollections.folderId` must be updated to the destination folder.
- **Ambiguity:** if more than one collection-type folder claims the same key, pick one
  deterministically (e.g. first by `id`).

## Shared Helper

`getClaimedLibraryKeys(folders)` is exported from `lib/plex-collection-sync.ts` (added in
the key-claiming feature). Import it directly — do not re-implement.

```ts
import { getClaimedLibraryKeys } from "@/lib/plex-collection-sync"
```

Returns `Map<string, AssetFolder>` — key → the first collection-type folder that claims it
(first in DB query result order — insertion order). Use `.get(key)` to resolve the destination folder
for each collection dir being migrated.

## Prerequisites

- Key-claiming spec (2026-04-27) must be deployed first.
