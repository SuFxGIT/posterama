# Refresh Data for Collections + Post-Normalize Refresh — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make "Refresh Data" work for collection posters (re-fetches Plex members + TMDB poster path), and automatically refresh affected titles after normalization.

**Architecture:** Three sequential tasks. Task 1 adds `getCollectionDetails` to `lib/tmdb.ts`. Task 2 adds a collection branch to `refreshCardData` in `lib/media-refresh.ts`. Task 3 wires post-normalize refresh into `lib/normalize.ts`.

**Tech Stack:** TypeScript strict, drizzle-orm, better-sqlite3, pino logger, vitest.

---

### Task 1: Add `getCollectionDetails` to `lib/tmdb.ts`

**Skills:** none

**Files:**
- Modify: `lib/tmdb.ts`
- Modify: `lib/tmdb.test.ts`

- [ ] **Load skills:** none apply

- [ ] **Write the failing test** in `lib/tmdb.test.ts`

  Update the existing import line (add `getCollectionDetails`):

  ```ts
  import { findBestCollectionMatch, getCollectionDetails } from "@/lib/tmdb"
  ```

  Then add the new describe block at the bottom of `lib/tmdb.test.ts`:

  ```ts
  describe("getCollectionDetails", () => {
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it("returns tmdbPosterPath from TMDB response", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ id: 10, poster_path: "/poster.jpg" }),
      }))
      const result = await getCollectionDetails(10, "test-key")
      expect(result).toEqual({ tmdbPosterPath: "/poster.jpg" })
    })

    it("returns null tmdbPosterPath when poster_path is absent", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ id: 10 }),
      }))
      const result = await getCollectionDetails(10, "test-key")
      expect(result).toEqual({ tmdbPosterPath: null })
    })

    it("throws TmdbUpstreamError on non-OK response", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404 }))
      await expect(getCollectionDetails(10, "test-key")).rejects.toThrow("TMDB returned HTTP 404")
    })
  })
  ```

- [ ] **Run to verify it fails**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/tmdb.test.ts 2>&1 | tail -10
  ```

  Expected: fails with `getCollectionDetails is not a function` or similar.

- [ ] **Implement `getCollectionDetails` in `lib/tmdb.ts`**

  Add after the `findBestCollectionMatch` function (around line 230):

  ```ts
  export async function getCollectionDetails(
    tmdbId: number,
    apiKey: string
  ): Promise<{ tmdbPosterPath: string | null }> {
    const data = await tmdbFetch(`/3/collection/${tmdbId}`, {}, apiKey)
    const d = data as Record<string, unknown>
    return { tmdbPosterPath: (d.poster_path as string | null) ?? null }
  }
  ```

- [ ] **Run to verify it passes**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/tmdb.test.ts 2>&1 | tail -5
  ```

  Expected: all tests pass.

- [ ] **Typecheck**

  ```bash
  cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | grep -v "^>" | grep -v "tsc --noEmit"
  ```

  Expected: no output.

- [ ] **Commit**

  ```bash
  cd /mnt/user/projects/git/posterama && git add lib/tmdb.ts lib/tmdb.test.ts && git commit -m "feat: add getCollectionDetails to tmdb.ts"
  ```

---

### Task 2: Collection branch in `refreshCardData` (`lib/media-refresh.ts`)

**Skills:** none

**Files:**
- Modify: `lib/media-refresh.ts`

Note: `lib/media-refresh.ts` has no unit test file — the existing test is manual/integration. No test file changes in this task.

- [ ] **Load skills:** none apply

- [ ] **Update imports in `lib/media-refresh.ts`**

  Replace the existing import block at the top:

  ```ts
  // FROM:
  import { and, eq } from "drizzle-orm"
  import { db, getAssetFolderById, getSettings } from "@/lib/db"
  import { posterMatches, seasonPosterStates } from "@/lib/schema"
  import { getMovieDetails, getTvDetails, TmdbConfigError } from "@/lib/tmdb"
  ```

  ```ts
  // TO:
  import { and, eq } from "drizzle-orm"
  import { db, getAssetFolderById, getSettings } from "@/lib/db"
  import { posterMatches, seasonPosterStates, plexCollections, collectionMembers } from "@/lib/schema"
  import { getMovieDetails, getTvDetails, getCollectionDetails, TmdbConfigError } from "@/lib/tmdb"
  import { fetchPlexCollectionMembers } from "@/lib/plex"
  ```

- [ ] **Add the collection branch to `refreshCardData`**

  In `refreshCardData`, after step 4 (thumb cache bust) and before step 5 (load `posterMatches`), insert the collection check. The current code at that point looks like:

  ```ts
  // 4. Delete cached thumb
  const cachePath = thumbCachePath(folderId, decodedTitle)
  if (existsSync(cachePath)) {
    logger.debug({ msg: "refresh_thumb_deleted", folderId, decodedTitle })
    unlinkSync(cachePath)
  }

  // 5. Load match
  const match = db
  ```

  Replace it with:

  ```ts
  // 4. Delete cached thumb
  const cachePath = thumbCachePath(folderId, decodedTitle)
  if (existsSync(cachePath)) {
    logger.debug({ msg: "refresh_thumb_deleted", folderId, decodedTitle })
    unlinkSync(cachePath)
  }

  // 4b. Collection branch — if this title is a plexCollection, handle separately
  const collectionRow = db
    .select()
    .from(plexCollections)
    .where(and(eq(plexCollections.folderId, folderId), eq(plexCollections.title, decodedTitle)))
    .get()

  if (collectionRow) {
    const settings = getSettings()

    // Re-fetch members from Plex
    if (collectionRow.plexRatingKey && settings?.plexUrl && settings?.plexToken) {
      const members = await fetchPlexCollectionMembers(settings.plexUrl, settings.plexToken, collectionRow.plexRatingKey)
      db.transaction((tx) => {
        tx.delete(collectionMembers).where(eq(collectionMembers.collectionId, collectionRow.id)).run()
        for (const { dirName } of members) {
          tx.insert(collectionMembers).values({ collectionId: collectionRow.id, memberTitle: dirName }).run()
        }
      })
    }

    // Re-fetch TMDB poster path
    if (collectionRow.tmdbId && settings?.tmdbApiKey) {
      const details = await getCollectionDetails(collectionRow.tmdbId, settings.tmdbApiKey)
      db.update(plexCollections)
        .set({ tmdbPosterPath: details.tmdbPosterPath })
        .where(eq(plexCollections.id, collectionRow.id))
        .run()
    }

    logger.info({ msg: "collection_refreshed", folderId, title: decodedTitle })
    return
  }

  // 5. Load match
  const match = db
  ```

- [ ] **Typecheck**

  ```bash
  cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | grep -v "^>" | grep -v "tsc --noEmit"
  ```

  Expected: no output.

- [ ] **Commit**

  ```bash
  cd /mnt/user/projects/git/posterama && git add lib/media-refresh.ts && git commit -m "feat: refresh collection members and TMDB poster path in refreshCardData"
  ```

---

### Task 3: Post-normalize refresh in `lib/normalize.ts`

**Skills:** none

**Files:**
- Modify: `lib/normalize.ts`
- Modify: `lib/__tests__/normalize.test.ts`

- [ ] **Load skills:** none apply

- [ ] **Write failing tests** in `lib/__tests__/normalize.test.ts`

  At the top of the test file, add `refreshCardData` to the `@/lib/media-refresh` mock. Find the existing mock:

  ```ts
  // There is no existing media-refresh mock — add one after the other vi.mock calls:
  vi.mock("@/lib/media-refresh", () => ({
    refreshCardData: vi.fn().mockResolvedValue(undefined),
  }))
  ```

  Add this import near the top with the other test imports:

  ```ts
  import { refreshCardData } from "@/lib/media-refresh"
  ```

  Add a new `describe` block after the existing `normalizeFolders — merge pass` tests. Uses the outer `FOLDER` and `SETTINGS` constants already declared at module scope.

  ```ts
  describe("normalizeFolders — post-normalize refresh", () => {
    beforeEach(() => {
      vi.mocked(fetchPlexCollections).mockResolvedValue([])
    })

    it("calls refreshCardData for each merged canonical title", async () => {
      const rows = [
        { folderId: "f1", title: "Ready or Not (2018)", tmdbId: 1, mediaType: "movie", matchSource: "plex", matchedAt: 0 },
        { folderId: "f1", title: "Ready or Not (2019)", tmdbId: 1, mediaType: "movie", matchSource: "plex", matchedAt: 0 },
      ]
      vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Ready or Not (2019)": 1 })
      mockSelect([FOLDER])     // assetFolders
      mockSelect(rows)          // posterMatches
      mockSelect([])            // plexCollections
      mockDelete()

      vi.mocked(fs.existsSync).mockImplementation((p) =>
        p === "/media/movies/Ready or Not (2018)" || p === "/media/movies/Ready or Not (2019)"
      )
      vi.mocked(fs.readdirSync).mockReturnValue([])

      await normalizeFolders()

      expect(refreshCardData).toHaveBeenCalledWith("f1", "Ready or Not (2019)")
      expect(refreshCardData).toHaveBeenCalledTimes(1)
    })

    it("calls refreshCardData for each renamed canonical title", async () => {
      const rows = [
        { folderId: "f1", title: "It (2017)", tmdbId: 5, mediaType: "movie", matchSource: "manual", matchedAt: 0 },
      ]
      vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "It (2017) (Remake)": 5 })
      mockSelect([FOLDER])
      mockSelect(rows)
      mockSelect([])
      mockDelete()
      mockInsert()

      vi.mocked(fs.existsSync).mockImplementation((p) => p === "/media/movies/It (2017)")

      await normalizeFolders()

      expect(refreshCardData).toHaveBeenCalledWith("f1", "It (2017) (Remake)")
      expect(refreshCardData).toHaveBeenCalledTimes(1)
    })

    it("does not call refreshCardData when nothing was normalized", async () => {
      const rows = [
        { folderId: "f1", title: "Inception (2010)", tmdbId: 9, mediaType: "movie", matchSource: "plex", matchedAt: 0 },
      ]
      vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Inception (2010)": 9 })
      mockSelect([FOLDER])
      mockSelect(rows)
      mockSelect([])

      await normalizeFolders()

      expect(refreshCardData).not.toHaveBeenCalled()
    })
  })
  ```

- [ ] **Run to verify the tests fail**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize 2>&1 | grep -E "FAIL|×|Tests " | head -10
  ```

  Expected: the new tests fail.

- [ ] **Add the `refreshCardData` mock import to `normalize.ts` and update `normalizeFolders`**

  In `lib/normalize.ts`, add `refreshCardData` to the imports:

  ```ts
  // ADD to existing import from "@/lib/media-refresh" — but that module isn't imported yet.
  // Add a new import line after the existing imports:
  import { refreshCardData } from "@/lib/media-refresh"
  ```

  At the top of the per-folder `for` loop (just after `let folderChanged = false`), add:

  ```ts
  const refreshTitles = new Set<string>()
  ```

  In the **merge pass**, after `merged++`, add:

  ```ts
  refreshTitles.add(canonicalDirName)
  ```

  In the **rename pass**, after `renamed++`, add:

  ```ts
  refreshTitles.add(canonicalDirName)
  ```

  After `if (folderChanged) refreshFolderStats(folder.id)` and before `onProgress?.(++current, total)`, add the refresh loop. **Important:** there are two `refreshFolderStats` calls in the file — target the one at the **end of the per-folder `for` loop** (after the collection pass closing brace `}`), NOT the early-exit in the collection error path. The surrounding code looks like this:

  ```ts
  // BEFORE (end of for loop, after closing } of collection pass):
      if (folderChanged) refreshFolderStats(folder.id)
      onProgress?.(++current, total)
    }
  ```

  Replace it with:

  ```ts
      if (folderChanged) refreshFolderStats(folder.id)
      for (const title of refreshTitles) {
        if (signal?.aborted) break
        try {
          await refreshCardData(folder.id, title)
        } catch (err) {
          logger.warn({
            msg: "normalize_refresh_failed",
            folderId: folder.id,
            title,
            err: err instanceof Error ? err.message : String(err),
          })
        }
      }
      onProgress?.(++current, total)
    }
  ```

- [ ] **Run to verify all normalize tests pass**

  ```bash
  cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/normalize 2>&1 | grep -E "FAIL|×|Tests " | head -10
  ```

  Expected: all tests pass (53 + 3 new = 56 passed).

- [ ] **Typecheck**

  ```bash
  cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | grep -v "^>" | grep -v "tsc --noEmit"
  ```

  Expected: no output.

- [ ] **Commit**

  ```bash
  cd /mnt/user/projects/git/posterama && git add lib/normalize.ts lib/__tests__/normalize.test.ts && git commit -m "feat: call refreshCardData for normalized titles after each folder pass"
  ```
