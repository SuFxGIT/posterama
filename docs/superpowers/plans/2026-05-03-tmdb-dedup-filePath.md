# TMDB Duplicate filePath Fix — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate React duplicate-key warnings caused by TMDB returning the same `file_path` across merged API responses.

**Architecture:** Add a single `dedupeByFilePath` pure utility to `lib/tmdb-images.ts`, then call it at the two merge points in the API routes. Fix is entirely server-side — no UI changes.

**Tech Stack:** TypeScript, vitest, Next.js App Router route handlers.

---

### Task 1: Add `dedupeByFilePath` utility with tests (TDD)

**Skills:** none

**Files:**
- Modify: `lib/tmdb-images.ts` (append at end of file)
- Test: `lib/__tests__/tmdb-images.test.ts:3` (import line), append `describe` block at end

- [ ] **Step 1: Update the import in the test file**

In `lib/__tests__/tmdb-images.test.ts`, line 3 — replace:
```ts
import { mapImage, sortByVoteDesc, mapImages } from "@/lib/tmdb-images"
```
with:
```ts
import { mapImage, sortByVoteDesc, mapImages, dedupeByFilePath } from "@/lib/tmdb-images"
```

- [ ] **Step 2: Append the failing test block**

Append at the end of `lib/__tests__/tmdb-images.test.ts`:
```ts
describe("dedupeByFilePath", () => {
  it("keeps the first occurrence when filePath is duplicated", () => {
    const imgs = [
      { filePath: "/a.jpg", seasonNumber: null },
      { filePath: "/a.jpg", seasonNumber: 1 },  // duplicate — different seasonNumber
      { filePath: "/b.jpg", seasonNumber: null },
    ]
    expect(dedupeByFilePath(imgs)).toEqual([
      { filePath: "/a.jpg", seasonNumber: null },
      { filePath: "/b.jpg", seasonNumber: null },
    ])
  })

  it("returns an empty array unchanged", () => {
    expect(dedupeByFilePath([])).toEqual([])
  })

  it("returns an array with no duplicates unchanged", () => {
    const imgs = [
      { filePath: "/a.jpg" },
      { filePath: "/b.jpg" },
    ]
    expect(dedupeByFilePath(imgs)).toEqual(imgs)
  })
})
```

- [ ] **Step 3: Run tests to confirm they fail**

```bash
npm test -- lib/__tests__/tmdb-images.test.ts
```

Expected: test suite fails with `SyntaxError: The requested module '@/lib/tmdb-images' does not provide an export named 'dedupeByFilePath'` — ESM throws at module load time when a named import doesn't exist.

- [ ] **Step 4: Add the utility to `lib/tmdb-images.ts`**

Append after the existing `mapImages` function (at the end of the file):
```ts
/** Removes duplicate entries by filePath, keeping the first occurrence. */
export function dedupeByFilePath<T extends { filePath: string }>(images: T[]): T[] {
  const seen = new Set<string>()
  return images.filter((i) => {
    if (seen.has(i.filePath)) return false
    seen.add(i.filePath)
    return true
  })
}
```

- [ ] **Step 5: Run tests to confirm they pass**

```bash
npm test -- lib/__tests__/tmdb-images.test.ts
```

Expected: all tests in the file pass (existing `mapImage`, `sortByVoteDesc`, `mapImages` suites plus new `dedupeByFilePath` suite).

- [ ] **Step 6: Commit**

```bash
git add lib/tmdb-images.ts lib/__tests__/tmdb-images.test.ts
git commit -m "feat: add dedupeByFilePath utility to lib/tmdb-images"
```

---

### Task 2: Apply dedup in `tv-images` route

**Skills:** none

**Files:**
- Modify: `app/api/tmdb/tv-images/route.ts:7` (import line)
- Modify: `app/api/tmdb/tv-images/route.ts:95` (posters assembly)

- [ ] **Step 1: Update the import (line 7)**

Replace:
```ts
import { mapImages, sortByVoteDesc, type TmdbImage, type TmdbImagesResponse } from "@/lib/tmdb-images"
```
with:
```ts
import { mapImages, sortByVoteDesc, dedupeByFilePath, type TmdbImage, type TmdbImagesResponse } from "@/lib/tmdb-images"
```

- [ ] **Step 2: Wrap the merged posters (line 95)**

Replace:
```ts
    posters:   [...sortByVoteDesc(showPosters), ...sortByVoteDesc(allSeasonPosters)],
```
with:
```ts
    posters:   dedupeByFilePath([...sortByVoteDesc(showPosters), ...sortByVoteDesc(allSeasonPosters)]),
```

- [ ] **Step 3: Run full test suite**

```bash
npm test
```

Expected: all tests pass.

- [ ] **Step 4: Commit**

```bash
git add app/api/tmdb/tv-images/route.ts
git commit -m "fix: dedup posters in tv-images route"
```

---

### Task 3: Apply dedup in `collection-images` route

**Skills:** none

**Files:**
- Modify: `app/api/tmdb/collection-images/route.ts:7` (import line)
- Modify: `app/api/tmdb/collection-images/route.ts:123-125` (response assembly)

- [ ] **Step 1: Update the import (line 7)**

Replace:
```ts
import { mapImages, sortByVoteDesc, type TmdbImagesResponse } from "@/lib/tmdb-images"
```
with:
```ts
import { mapImages, sortByVoteDesc, dedupeByFilePath, type TmdbImagesResponse } from "@/lib/tmdb-images"
```

- [ ] **Step 2: Wrap all three merged arrays (lines 123–125)**

Replace:
```ts
    posters:   [...sortByVoteDesc(collPosters),   ...sortByVoteDesc(memberPosters)],
    backdrops: [...sortByVoteDesc(collBackdrops), ...sortByVoteDesc(memberBackdrops)],
    logos:     sortByVoteDesc(memberLogos),
```
with:
```ts
    posters:   dedupeByFilePath([...sortByVoteDesc(collPosters),   ...sortByVoteDesc(memberPosters)]),
    backdrops: dedupeByFilePath([...sortByVoteDesc(collBackdrops), ...sortByVoteDesc(memberBackdrops)]),
    logos:     dedupeByFilePath(sortByVoteDesc(memberLogos)),
```

- [ ] **Step 3: Run full test suite**

```bash
npm test
```

Expected: all tests pass.

- [ ] **Step 4: Run typecheck**

```bash
npm run typecheck
```

Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add app/api/tmdb/collection-images/route.ts
git commit -m "fix: dedup posters, backdrops, and logos in collection-images route"
```
