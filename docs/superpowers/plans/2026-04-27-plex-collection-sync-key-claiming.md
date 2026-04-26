# Plex Collection Sync — Library Key Claiming — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prevent `plexCollectionSync` from creating collection directories inside movie/TV-type folders when a dedicated `collection`-type folder already claims those library keys.

**Architecture:** Add a `getClaimedLibraryKeys` exported helper that builds a `Map<string, AssetFolder>` from all collection-type folders. Call it once inside `plexCollectionSync` after the `folders` array is built; use the map to skip any library key (on a non-collection folder) that is already claimed. No schema, API, or UI changes.

**Tech Stack:** TypeScript, Drizzle ORM, better-sqlite3, Vitest

---

## Files Changed

| File | Change |
|---|---|
| `lib/plex-collection-sync.ts` | Add `getClaimedLibraryKeys` export; add `AssetFolder` to schema import; insert two lines in `plexCollectionSync` |
| `lib/__tests__/plex-collection-sync.test.ts` | New test file covering `getClaimedLibraryKeys` unit tests |

---

### Task 1: Unit-test `getClaimedLibraryKeys`

**Skills:** none

**Files:**
- Create: `lib/__tests__/plex-collection-sync.test.ts`

Write the tests first (TDD: they will fail until Task 2 implements the helper). The module-level mocks are required — `plex-collection-sync.ts` imports `@/lib/db` at load time, which opens a SQLite connection.

- [ ] **Step 1: Create the test file**

```ts
// lib/__tests__/plex-collection-sync.test.ts
// @vitest-environment node
import { vi, describe, it, expect } from "vitest"

// plex-collection-sync.ts imports @/lib/db at module load, which opens a SQLite
// connection. Mock it before any imports to prevent the connection attempt.
vi.mock("@/lib/db", () => ({
  db: { select: vi.fn(), delete: vi.fn(), insert: vi.fn(), transaction: vi.fn() },
  getSettings: vi.fn(),
}))

vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))

vi.mock("@/lib/folder-stats", () => ({
  refreshFolderStats: vi.fn(),
}))

import { getClaimedLibraryKeys } from "@/lib/plex-collection-sync"
import type { AssetFolder } from "@/lib/schema"

function folder(overrides: Partial<AssetFolder> & { id: string }): AssetFolder {
  return {
    label: "Test",
    type: "movie",
    path: "/assets/test",
    plexLibraryKeys: null,
    createdAt: 0,
    updatedAt: 0,
    totalCount: 0,
    matchedCount: 0,
    unmatchedCount: 0,
    withPosterCount: 0,
    collectionCount: 0,
    ...overrides,
  }
}

describe("getClaimedLibraryKeys", () => {
  it("returns empty map when no folders have plexLibraryKeys", () => {
    const result = getClaimedLibraryKeys([
      folder({ id: "f1", type: "collection", plexLibraryKeys: null }),
    ])
    expect(result.size).toBe(0)
  })

  it("returns empty map when no collection-type folders exist", () => {
    const result = getClaimedLibraryKeys([
      folder({ id: "f1", type: "movie", plexLibraryKeys: '["1"]' }),
      folder({ id: "f2", type: "tv",    plexLibraryKeys: '["2"]' }),
    ])
    expect(result.size).toBe(0)
  })

  it("maps each key to its collection folder", () => {
    const col = folder({ id: "c1", type: "collection", plexLibraryKeys: '["1","2"]' })
    const result = getClaimedLibraryKeys([col])
    expect(result.get("1")).toBe(col)
    expect(result.get("2")).toBe(col)
  })

  it("first folder wins when two collection folders share a key", () => {
    const col1 = folder({ id: "c1", type: "collection", plexLibraryKeys: '["1"]' })
    const col2 = folder({ id: "c2", type: "collection", plexLibraryKeys: '["1"]' })
    const result = getClaimedLibraryKeys([col1, col2])
    expect(result.get("1")).toBe(col1)
  })

  it("ignores movie/tv folders even if they have library keys", () => {
    const result = getClaimedLibraryKeys([
      folder({ id: "f1", type: "movie", plexLibraryKeys: '["1"]' }),
      folder({ id: "c1", type: "collection", plexLibraryKeys: '["2"]' }),
    ])
    expect(result.has("1")).toBe(false)
    expect(result.has("2")).toBe(true)
  })

  it("handles malformed JSON in plexLibraryKeys gracefully", () => {
    const col = folder({ id: "c1", type: "collection", plexLibraryKeys: "not-json" })
    expect(() => getClaimedLibraryKeys([col])).not.toThrow()
    const result = getClaimedLibraryKeys([col])
    expect(result.size).toBe(0)
  })
})
```

- [ ] **Step 2: Run tests — expect FAIL (import not yet exported)**

```bash
npx vitest run lib/__tests__/plex-collection-sync.test.ts
```

Expected: test file fails — `SyntaxError: The requested module '…/plex-collection-sync.ts' does not provide an export named 'getClaimedLibraryKeys'`. No tests run.

---

### Task 2: Implement `getClaimedLibraryKeys` and wire it into `plexCollectionSync`

**Skills:** none

**Files:**
- Modify: `lib/plex-collection-sync.ts`

- [ ] **Step 1: Add `AssetFolder` to the schema import**

The current import line in `lib/plex-collection-sync.ts` is:
```ts
import { assetFolders, plexCollections, collectionMembers, parsePlexKeys } from "@/lib/schema"
```

Change it to (inline `type` — single import statement, idiomatic TypeScript):
```ts
import { assetFolders, plexCollections, collectionMembers, parsePlexKeys, type AssetFolder } from "@/lib/schema"
```

- [ ] **Step 2: Add the `getClaimedLibraryKeys` export**

Insert immediately after the `replaceCollectionMembersInTx` function (before `export async function plexCollectionSync`):

```ts
/**
 * Returns a map of Plex library key → the first collection-type folder that claims it.
 * Keys assigned to a collection-type folder are "claimed" — non-collection folders
 * should skip them so collection dirs are only created under the dedicated folder.
 *
 * Supports both `.has(key)` (claiming check) and `.get(key)` (destination lookup).
 */
export function getClaimedLibraryKeys(folders: AssetFolder[]): Map<string, AssetFolder> {
  const map = new Map<string, AssetFolder>()
  for (const folder of folders) {
    if (folder.type !== "collection") continue
    for (const key of parsePlexKeys(folder.plexLibraryKeys)) {
      if (!map.has(key)) map.set(key, folder)
    }
  }
  return map
}
```

- [ ] **Step 3: Run the unit tests — expect PASS**

```bash
npx vitest run lib/__tests__/plex-collection-sync.test.ts
```

Expected: all 6 tests pass.

- [ ] **Step 4: Add Change 1 — build the claimed-key map inside `plexCollectionSync`**

Locate the line:
```ts
  const folders = db.select().from(assetFolders).all().filter((f) => f.plexLibraryKeys)
```

Insert immediately after it (before the comment `// Pass 1: collect all pending collections; track folders with fully successful fetches`):
```ts
  const claimedByCollectionFolder = getClaimedLibraryKeys(folders)
```

- [ ] **Step 5: Add Change 2 — per-key skip guard**

Locate the inner key loop. It currently reads:
```ts
    for (const key of libraryKeys) {
      if (signal.aborted) break
      logger.debug({ msg: "plex_collection_sync_fetching", folderId: folder.id, libraryKey: key })
```

Insert the skip guard as the second statement inside the loop body (immediately after `if (signal.aborted) break`):
```ts
    for (const key of libraryKeys) {
      if (signal.aborted) break
      if (folder.type !== "collection" && claimedByCollectionFolder.has(key)) continue
      logger.debug({ msg: "plex_collection_sync_fetching", folderId: folder.id, libraryKey: key })
```

- [ ] **Step 6: Run typecheck — expect 0 errors**

```bash
npm run typecheck
```

Expected: no output (exit 0).

- [ ] **Step 7: Run full lib test suite — expect all pass**

```bash
npx vitest run lib/__tests__/
```

Expected: all tests pass (208 pre-existing + 6 new = 214 total).

- [ ] **Step 8: Commit**

```bash
git add lib/plex-collection-sync.ts lib/__tests__/plex-collection-sync.test.ts
git commit -m "feat: skip claimed library keys in plexCollectionSync when collection folder exists"
```
