# Normalize Folders Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: ✅ Implemented**

**Goal:** Add a `normalize-folders` scheduled task that renames mismatched poster directories and merges duplicates to match Plex canonical names.

**Architecture:** New `lib/normalize.ts` module with `normalizeFolders()` function. DB schema gains one column (`run_after_library_sync`). Scheduler registers the handler, adds it to the `"library"` mutex group, and chains it after `library-sync`/`library-resync` when the toggle is on. UI replaces `ClearThumbnailsCard` with a combined `MaintenanceCard` housing both `normalize-folders` and `clear-thumbnails`.

**Tech Stack:** TypeScript, Drizzle ORM (better-sqlite3), Node.js `fs` module, Next.js App Router, TanStack Query v5, shadcn/ui (radix-lyra preset)

---

## File Map

| File | Action |
|------|--------|
| `lib/schema.ts` | Add `runAfterLibrarySync` column to `scheduledTasks` |
| `drizzle/migrations/0001_add_run_after_library_sync.sql` | New migration |
| `lib/normalize.ts` | New — `normalizeFolders()` function |
| `lib/__tests__/normalize.test.ts` | New — unit tests |
| `lib/db.ts` | Seed `normalize-folders`; add label-sync line |
| `lib/validators.ts` | Add `runAfterLibrarySync` to `patchScheduledTaskSchema` |
| `app/api/schedule/route.ts` | Add `runAfterLibrarySync` to `ScheduledTaskResponse` type |
| `app/api/schedule/[id]/route.ts` | Handle `runAfterLibrarySync` in PATCH |
| `lib/scheduler.ts` | Register handler; add to mutex; auto-run chain |
| `lib/__tests__/scheduler.test.ts` | Add test for auto-run chain |
| `app/schedule/page.tsx` | Add `MaintenanceCard`, `extraControls`, checkbox; widen types |

---

## Task 1: Schema + migration

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/schema.ts`
- Create: `drizzle/migrations/0001_add_run_after_library_sync.sql`

- [ ] **Step 1: Load skills**

  Read the following skill in full before proceeding:
  - `superpowers:drizzle-orm`

- [ ] **Step 2: Add column to schema**

  In `lib/schema.ts`, add `runAfterLibrarySync` to the `scheduledTasks` table definition. The existing definition ends at `lastRunError`. Add the new field after it:

  ```ts
  // existing fields:
  lastRunError: text("last_run_error"),
  // new field:
  runAfterLibrarySync: integer("run_after_library_sync").notNull().default(0),
  ```

  Full updated table for reference:

  ```ts
  export const scheduledTasks = sqliteTable("scheduled_tasks", {
    id: text("id").primaryKey(),
    label: text("label").notNull(),
    enabled: integer("enabled").notNull().default(0),
    cronExpr: text("cron_expr").notNull().default("0 3 * * *"),
    lastRunAt: integer("last_run_at"),
    lastRunStatus: text("last_run_status"),
    lastRunError: text("last_run_error"),
    runAfterLibrarySync: integer("run_after_library_sync").notNull().default(0),
  })
  ```

- [ ] **Step 3: Create migration file**

  Create `drizzle/migrations/0001_add_run_after_library_sync.sql`:

  ```sql
  ALTER TABLE `scheduled_tasks` ADD COLUMN `run_after_library_sync` integer NOT NULL DEFAULT 0;
  ```

- [ ] **Step 4: Verify typecheck passes**

  ```bash
  npm run typecheck
  ```

  Expected: 0 errors.

- [ ] **Step 5: Commit**

  ```bash
  git add lib/schema.ts drizzle/migrations/0001_add_run_after_library_sync.sql
  git commit -m "feat: add run_after_library_sync column to scheduled_tasks"
  ```

---

## Task 2: `lib/normalize.ts` — core algorithm

**Skills:** `drizzle-orm`

**Files:**
- Create: `lib/normalize.ts`
- Create: `lib/__tests__/normalize.test.ts`

- [ ] **Step 1: Load skills**

  Read the following skill in full before proceeding:
  - `superpowers:drizzle-orm`

- [ ] **Step 2: Write failing tests**

  Create `lib/__tests__/normalize.test.ts`:

  ```ts
  // @vitest-environment node
  import { vi, describe, it, expect, beforeEach } from "vitest"

  vi.mock("fs", () => ({
    copyFileSync: vi.fn(),
    existsSync: vi.fn(),
    mkdirSync: vi.fn(),
    readdirSync: vi.fn(),
    renameSync: vi.fn(),
    rmdirSync: vi.fn(),
    unlinkSync: vi.fn(),
  }))

  vi.mock("@/lib/db", () => ({
    db: {
      select: vi.fn(),
      insert: vi.fn(),
      delete: vi.fn(),
    },
    getSettings: vi.fn(),
  }))

  vi.mock("@/lib/schema", () => ({
    assetFolders: {},
    posterMatches: {},
    parsePlexKeys: vi.fn(),
  }))

  vi.mock("@/lib/plex", () => ({
    fetchPlexTmdbMap: vi.fn(),
  }))

  vi.mock("@/lib/folder-stats", () => ({
    refreshFolderStats: vi.fn(),
  }))

  vi.mock("@/lib/logger", () => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  }))

  vi.mock("@/lib/posters", () => ({
    POSTER_FILENAMES: ["poster.jpg", "poster.jpeg", "poster.png", "poster.webp"],
  }))

  import * as fs from "fs"
  import { db, getSettings } from "@/lib/db"
  import { parsePlexKeys } from "@/lib/schema"
  import { fetchPlexTmdbMap } from "@/lib/plex"
  import { refreshFolderStats } from "@/lib/folder-stats"
  import { normalizeFolders } from "@/lib/normalize"

  // Helper: build a fluent Drizzle mock chain ending with the given value
  function mockSelect(returnValue: unknown) {
    const get = vi.fn().mockReturnValue(returnValue)
    const where = vi.fn().mockReturnValue({ get, all: vi.fn().mockReturnValue(returnValue) })
    const from = vi.fn().mockReturnValue({ where, all: vi.fn().mockReturnValue(returnValue) })
    vi.mocked(db.select).mockReturnValueOnce({ from } as any)
    return { from, where, get }
  }

  function mockInsert() {
    const run = vi.fn()
    const onConflictDoNothing = vi.fn().mockReturnValue({ run })
    const values = vi.fn().mockReturnValue({ run, onConflictDoNothing })
    vi.mocked(db.insert).mockReturnValueOnce({ values } as any)
    return { values, run }
  }

  function mockDelete() {
    const run = vi.fn()
    const where = vi.fn().mockReturnValue({ run })
    vi.mocked(db.delete).mockReturnValue({ where } as any)
    return { where, run }
  }

  const FOLDER = { id: "f1", path: "/media/movies", type: "movie", plexLibraryKeys: '["1"]' }
  const SETTINGS = { plexUrl: "http://plex:32400", plexToken: "tok" }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(parsePlexKeys).mockReturnValue(["1"])
    vi.mocked(getSettings).mockReturnValue(SETTINGS as any)
  })

  describe("normalizeFolders — no Plex config", () => {
    it("skips folder when plexUrl is missing", async () => {
      mockSelect([FOLDER])          // db.select call #1: assetFolders
      mockSelect([])                // db.select call #2: posterMatches
      vi.mocked(getSettings).mockReturnValue({ plexUrl: "", plexToken: "tok" } as any)

      const result = await normalizeFolders()
      expect(fetchPlexTmdbMap).not.toHaveBeenCalled()
      expect(result).toEqual({ renamed: 0, merged: 0, skipped: 0, conflicts: 0 })
    })

    it("skips folder when libraryKeys is empty", async () => {
      mockSelect([FOLDER])          // db.select call #1: assetFolders
      mockSelect([])                // db.select call #2: posterMatches
      vi.mocked(parsePlexKeys).mockReturnValue([])

      const result = await normalizeFolders()
      expect(fetchPlexTmdbMap).not.toHaveBeenCalled()
      expect(result).toEqual({ renamed: 0, merged: 0, skipped: 0, conflicts: 0 })
    })
  })

  describe("normalizeFolders — merge pass", () => {
    it("moves poster from stale to canonical, deletes stale dir and DB row", async () => {
      // folders
      mockSelect([FOLDER])
      // posterMatches for folder
      const rows = [
        { folderId: "f1", title: "Ready or Not (2019)", tmdbId: 503919, mediaType: "movie", matchSource: "search", matchedAt: 1000 },
        { folderId: "f1", title: "Ready or Not",        tmdbId: 503919, mediaType: "movie", matchSource: "plex",   matchedAt: 2000 },
      ]
      mockSelect(rows)

      vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Ready or Not": 503919 })
      // canonical exists on disk
      vi.mocked(fs.existsSync).mockImplementation((p: any) => {
        if (String(p).endsWith("Ready or Not")) return true
        if (String(p).endsWith("poster.jpg") && String(p).includes("Ready or Not (2019)")) return true
        if (String(p).endsWith("poster.jpg") && String(p).includes("Ready or Not/")) return false
        return false
      })
      vi.mocked(fs.readdirSync).mockReturnValue([] as any)
      mockDelete()
      mockInsert() // not called in this path since canonical exists

      const result = await normalizeFolders()
      expect(fs.copyFileSync).toHaveBeenCalledWith(
        "/media/movies/Ready or Not (2019)/poster.jpg",
        "/media/movies/Ready or Not/poster.jpg"
      )
      expect(fs.unlinkSync).toHaveBeenCalledWith("/media/movies/Ready or Not (2019)/poster.jpg")
      expect(fs.rmdirSync).toHaveBeenCalledWith("/media/movies/Ready or Not (2019)", { recursive: true })
      expect(refreshFolderStats).toHaveBeenCalledWith("f1")
      expect(result.merged).toBe(1)
      expect(result.conflicts).toBe(0)
    })

    it("counts conflict when both canonical and stale have poster", async () => {
      mockSelect([FOLDER])
      const rows = [
        { folderId: "f1", title: "Dir A", tmdbId: 1, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
        { folderId: "f1", title: "Dir B", tmdbId: 1, mediaType: "movie", matchSource: "plex", matchedAt: 2000 },
      ]
      mockSelect(rows)

      vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Dir A": 1 })
      // both have poster.jpg
      vi.mocked(fs.existsSync).mockReturnValue(true)

      const result = await normalizeFolders()
      expect(fs.copyFileSync).not.toHaveBeenCalled()
      expect(result.conflicts).toBe(1)
      expect(result.merged).toBe(0)
    })

    it("skips stale dir when files remain after removing poster", async () => {
      mockSelect([FOLDER])
      const rows = [
        { folderId: "f1", title: "Canon", tmdbId: 99, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
        { folderId: "f1", title: "Stale", tmdbId: 99, mediaType: "movie", matchSource: "plex", matchedAt: 2000 },
      ]
      mockSelect(rows)

      vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ Canon: 99 })
      vi.mocked(fs.existsSync).mockImplementation((p: any) => {
        // canonical has no poster, stale has poster
        if (String(p).includes("Canon/poster")) return false
        if (String(p).includes("Stale/poster")) return true
        if (String(p).endsWith("Canon")) return true
        return false
      })
      // after unlinkSync, other files remain
      vi.mocked(fs.readdirSync).mockReturnValue(["extras.jpg"] as any)

      const result = await normalizeFolders()
      expect(fs.rmdirSync).not.toHaveBeenCalled()
      expect(result.merged).toBe(0)
      expect(result.skipped).toBe(0) // not skipped, just safely left alone
    })
  })

  describe("normalizeFolders — rename pass", () => {
    it("renames dir on disk and updates DB row", async () => {
      mockSelect([FOLDER])
      const rows = [
        { folderId: "f1", title: "Wrong Name (2020)", tmdbId: 42, mediaType: "movie", matchSource: "search", matchedAt: 1000 },
      ]
      mockSelect(rows)

      vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Correct Name": 42 })
      // canonical dir does not exist yet
      vi.mocked(fs.existsSync).mockReturnValue(false)
      mockDelete()
      mockInsert()

      const result = await normalizeFolders()
      expect(fs.renameSync).toHaveBeenCalledWith(
        "/media/movies/Wrong Name (2020)",
        "/media/movies/Correct Name"
      )
      expect(refreshFolderStats).toHaveBeenCalledWith("f1")
      expect(result.renamed).toBe(1)
    })

    it("does not rename when canonical dir already exists on disk", async () => {
      mockSelect([FOLDER])
      const rows = [
        { folderId: "f1", title: "Old Name", tmdbId: 7, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
      ]
      mockSelect(rows)

      vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "New Name": 7 })
      vi.mocked(fs.existsSync).mockReturnValue(true) // canonical dir exists — blocked

      const result = await normalizeFolders()
      expect(fs.renameSync).not.toHaveBeenCalled()
      expect(result.renamed).toBe(0)
    })

    it("skips dir not found in Plex", async () => {
      mockSelect([FOLDER])
      const rows = [
        { folderId: "f1", title: "Some Movie", tmdbId: 5, mediaType: "movie", matchSource: "plex", matchedAt: 1000 },
      ]
      mockSelect(rows)

      // Plex doesn't know about this tmdbId
      vi.mocked(fetchPlexTmdbMap).mockResolvedValue({ "Other Movie": 999 })
      vi.mocked(fs.existsSync).mockReturnValue(false)

      const result = await normalizeFolders()
      expect(fs.renameSync).not.toHaveBeenCalled()
      expect(result.renamed).toBe(0)
    })
  })
  ```

- [ ] **Step 3: Run tests to confirm they fail**

  ```bash
  npx vitest run lib/__tests__/normalize.test.ts
  ```

  Expected: all fail with "Cannot find module '@/lib/normalize'".

- [ ] **Step 4: Implement `lib/normalize.ts`**

  Create `lib/normalize.ts`:

  ```ts
  // lib/normalize.ts — server-only module — never import in Client Components.
  import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    renameSync,
    rmdirSync,
    unlinkSync,
  } from "fs"
  import { join } from "path"
  import { and, eq } from "drizzle-orm"
  import { db, getSettings } from "@/lib/db"
  import { assetFolders, posterMatches, parsePlexKeys } from "@/lib/schema"
  import { fetchPlexTmdbMap } from "@/lib/plex"
  import { POSTER_FILENAMES } from "@/lib/posters"
  import { refreshFolderStats } from "@/lib/folder-stats"
  import { logger } from "@/lib/logger"

  export type NormalizeResult = {
    renamed: number     // single dirs renamed to match Plex canonical name
    merged: number      // stale dirs successfully merged into canonical
    skipped: number     // dirs/groups skipped due to errors
    conflicts: number   // stale dirs skipped because both dirs have a poster
  }

  export async function normalizeFolders(
    signal?: AbortSignal,
    onProgress?: (current: number, total: number) => void
  ): Promise<NormalizeResult> {
    const folders = db.select().from(assetFolders).all()
    const total = folders.length
    let current = 0
    onProgress?.(0, total)

    let renamed = 0
    let merged = 0
    let skipped = 0
    let conflicts = 0

    for (const folder of folders) {
      signal?.throwIfAborted()

      const rows = db
        .select()
        .from(posterMatches)
        .where(eq(posterMatches.folderId, folder.id))
        .all()

      const settings = getSettings()
      const libraryKeys = parsePlexKeys(folder.plexLibraryKeys)
      if (!settings?.plexUrl || !settings.plexToken || libraryKeys.length === 0) {
        logger.info({ msg: "normalize_skipped_no_plex", folderId: folder.id })
        onProgress?.(++current, total)
        continue
      }

      const folderType = folder.type as "movie" | "tv"
      const baseUrl = settings.plexUrl.replace(/\/+$/, "")

      let plexMap: Record<string, number>
      try {
        plexMap = await fetchPlexTmdbMap(baseUrl, settings.plexToken, libraryKeys, folderType)
      } catch (err) {
        logger.error({
          msg: "normalize_plex_map_failed",
          folderId: folder.id,
          err: err instanceof Error ? err.message : String(err),
        })
        throw err
      }

      // Invert: tmdbId → canonicalDirName
      const tmdbToDir = new Map<number, string>()
      for (const [dirName, tmdbId] of Object.entries(plexMap)) {
        tmdbToDir.set(tmdbId, dirName)
      }

      // Group rows by tmdbId
      const groups = new Map<number, typeof rows>()
      for (const row of rows) {
        const group = groups.get(row.tmdbId) ?? []
        group.push(row)
        groups.set(row.tmdbId, group)
      }

      let folderChanged = false

      // MERGE PASS — groups with 2+ rows for the same tmdbId
      const sortedTmdbIds = [...groups.keys()].sort((a, b) => a - b)
      for (const tmdbId of sortedTmdbIds) {
        const group = groups.get(tmdbId)!
        if (group.length < 2) continue

        const canonicalDirName = tmdbToDir.get(tmdbId)
        if (!canonicalDirName) {
          skipped += group.length - 1  // all stale dirs would be skipped
          logger.info({ msg: "normalize_skipped_not_in_plex", folderId: folder.id, tmdbId })
          continue
        }

        const canonicalPath = join(folder.path, canonicalDirName)
        if (!existsSync(canonicalPath)) {
          mkdirSync(canonicalPath, { recursive: true })
          db.insert(posterMatches)
            .values({
              folderId: folder.id,
              title: canonicalDirName,
              tmdbId,
              mediaType: group[0]!.mediaType,
              matchSource: "plex",
              matchedAt: Date.now(),
            })
            .onConflictDoNothing()
            .run()
        }

        const staleDirs = group.map((r) => r.title).filter((t) => t !== canonicalDirName)
        for (const staleDir of staleDirs) {
          try {
            const canonicalHasPoster = POSTER_FILENAMES.some((f) =>
              existsSync(join(canonicalPath, f))
            )
            const stalePosterFilename = POSTER_FILENAMES.find((f) =>
              existsSync(join(folder.path, staleDir, f))
            )
            const staleHasPoster = !!stalePosterFilename

            if (canonicalHasPoster && staleHasPoster) {
              conflicts++
              logger.info({
                msg: "normalize_conflict",
                folderId: folder.id,
                canonical: canonicalDirName,
                stale: staleDir,
              })
              continue
            }

            if (staleHasPoster && stalePosterFilename) {
              copyFileSync(
                join(folder.path, staleDir, stalePosterFilename),
                join(canonicalPath, stalePosterFilename)
              )
              unlinkSync(join(folder.path, staleDir, stalePosterFilename))
            }

            const remaining = readdirSync(join(folder.path, staleDir))
            if (remaining.length > 0) {
              logger.info({ msg: "normalize_stale_not_empty", folderId: folder.id, staleDir })
              continue
            }

            rmdirSync(join(folder.path, staleDir), { recursive: true })
            db.delete(posterMatches)
              .where(
                and(
                  eq(posterMatches.folderId, folder.id),
                  eq(posterMatches.title, staleDir)
                )
              )
              .run()
            merged++
            folderChanged = true
          } catch (err) {
            logger.error({
              msg: "normalize_disk_error",
              folderId: folder.id,
              staleDir,
              err: err instanceof Error ? err.message : String(err),
            })
            skipped++
          }
        }
      }

      // RENAME PASS — single-entry groups where dir name !== canonical
      for (const tmdbId of sortedTmdbIds) {
        const group = groups.get(tmdbId)!
        if (group.length !== 1) continue

        const row = group[0]!
        const canonicalDirName = tmdbToDir.get(tmdbId)
        if (!canonicalDirName || row.title === canonicalDirName) continue

        const currentPath = join(folder.path, row.title)
        const canonicalPath = join(folder.path, canonicalDirName)

        if (existsSync(canonicalPath)) {
          logger.info({
            msg: "normalize_rename_blocked",
            folderId: folder.id,
            current: row.title,
            canonical: canonicalDirName,
          })
          continue
        }

        try {
          renameSync(currentPath, canonicalPath)
          db.delete(posterMatches)
            .where(
              and(
                eq(posterMatches.folderId, folder.id),
                eq(posterMatches.title, row.title)
              )
            )
            .run()
          db.insert(posterMatches)
            .values({
              folderId: folder.id,
              title: canonicalDirName,
              tmdbId: row.tmdbId,
              mediaType: row.mediaType,
              matchSource: "plex",
              matchedAt: Date.now(),
            })
            .onConflictDoNothing()
            .run()
          renamed++
          folderChanged = true
          logger.info({
            msg: "normalize_renamed",
            folderId: folder.id,
            from: row.title,
            to: canonicalDirName,
          })
        } catch (err) {
          logger.error({
            msg: "normalize_rename_error",
            folderId: folder.id,
            dir: row.title,
            err: err instanceof Error ? err.message : String(err),
          })
          skipped++
        }
      }

      if (folderChanged) refreshFolderStats(folder.id)
      onProgress?.(++current, total)
    }

    return { renamed, merged, skipped, conflicts }
  }
  ```

- [ ] **Step 5: Run tests to confirm they pass**

  ```bash
  npx vitest run lib/__tests__/normalize.test.ts
  ```

  Expected: all tests pass.

- [ ] **Step 6: Run full test suite**

  ```bash
  npx vitest run
  ```

  Expected: all tests pass, no regressions.

- [ ] **Step 7: Typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: 0 errors.

- [ ] **Step 8: Commit**

  ```bash
  git add lib/normalize.ts lib/__tests__/normalize.test.ts
  git commit -m "feat: add normalizeFolders core algorithm"
  ```

---

## Task 3: Data layer wiring — DB seed, validators, API routes

**Skills:** `drizzle-orm`

**Files:**
- Modify: `lib/db.ts`
- Modify: `lib/validators.ts`
- Modify: `app/api/schedule/route.ts`
- Modify: `app/api/schedule/[id]/route.ts`

- [ ] **Step 1: Load skills**

  Read the following skill in full before proceeding:
  - `superpowers:drizzle-orm`

- [ ] **Step 2: Seed `normalize-folders` in `lib/db.ts`**

  In the `db.insert(scheduledTasks).values([...])` block, add:

  ```ts
  { id: "normalize-folders", label: "Normalize Folders", enabled: 0, cronExpr: "0 5 * * *" },
  ```

  After the existing label-sync lines, add:

  ```ts
  db.update(scheduledTasks).set({ label: "Normalize Folders" }).where(eq(scheduledTasks.id, "normalize-folders")).run()
  ```

- [ ] **Step 3: Widen `patchScheduledTaskSchema` in `lib/validators.ts`**

  Add `runAfterLibrarySync` to the schema:

  ```ts
  export const patchScheduledTaskSchema = z.object({
    enabled: z.boolean().optional(),
    cronExpr: z.string().min(1).optional(),
    runAfterLibrarySync: z.boolean().optional(),
  })
  ```

- [ ] **Step 4: Add `runAfterLibrarySync` to `ScheduledTaskResponse` in `app/api/schedule/route.ts`**

  Add the field to the type:

  ```ts
  export type ScheduledTaskResponse = {
    id: string
    label: string
    enabled: number
    cronExpr: string
    lastRunAt: number | null
    lastRunStatus: string | null
    lastRunError: string | null
    runAfterLibrarySync: number   // 0 | 1
    nextRun: string | null
    running: boolean
    progress: { current: number; total: number } | null
  }
  ```

  The `...row` spread in the GET handler already includes the new column automatically.

- [ ] **Step 5: Handle `runAfterLibrarySync` in PATCH in `app/api/schedule/[id]/route.ts`**

  In the PATCH handler, after the existing `if (parsed.data.cronExpr !== undefined)` line, add:

  ```ts
  if (parsed.data.runAfterLibrarySync !== undefined)
    update.runAfterLibrarySync = parsed.data.runAfterLibrarySync ? 1 : 0
  ```

- [ ] **Step 6: Typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: 0 errors.

- [ ] **Step 7: Commit**

  ```bash
  git add lib/db.ts lib/validators.ts app/api/schedule/route.ts app/api/schedule/[id]/route.ts
  git commit -m "feat: wire normalize-folders task data layer"
  ```

---

## Task 4: Scheduler — register handler, mutex group, auto-run chain

**Skills:** none

**Files:**
- Modify: `lib/scheduler.ts`
- Modify: `lib/__tests__/scheduler.test.ts`

- [ ] **Step 1: Register the handler in `lib/scheduler.ts`**

  Add the import at the top of `lib/scheduler.ts` alongside the existing imports:

  ```ts
  import { normalizeFolders } from "@/lib/normalize"
  ```

  In `TASK_MUTEX_GROUPS`, add:

  ```ts
  "normalize-folders": "library",
  ```

  In `TASK_HANDLERS`, add:

  ```ts
  "normalize-folders": (sig, onP) => normalizeFolders(sig, onP).then(() => undefined),
  ```

- [ ] **Step 2: Add auto-run chain inside `runTask`**

  In the `promise` IIFE inside `runTask`, find the success block:

  ```ts
  if (!controller.signal.aborted) {
    db.update(scheduledTasks)
      .set({ lastRunAt: Date.now(), lastRunStatus: "success", lastRunError: null })
      .where(eq(scheduledTasks.id, id))
      .run()
    logger.info({ msg: "task_completed", taskId: id })
  }
  ```

  Add the auto-run chain immediately after `logger.info({ msg: "task_completed", ... })`:

  ```ts
      // Auto-chain: fire normalize-folders after library sync if configured
      if (id === "library-sync" || id === "library-resync") {
        const normalizeRow = db
          .select({ runAfterLibrarySync: scheduledTasks.runAfterLibrarySync })
          .from(scheduledTasks)
          .where(eq(scheduledTasks.id, "normalize-folders"))
          .get()
        if (normalizeRow?.runAfterLibrarySync) {
          void runTask("normalize-folders")
        }
      }
  ```

- [ ] **Step 3: Add mock for `normalize` in scheduler test and fix default `db.select` chain**

  In `lib/__tests__/scheduler.test.ts`, add to the top-level mocks:

  ```ts
  vi.mock("@/lib/normalize", () => ({
    normalizeFolders: vi.fn(),
  }))
  ```

  And import it:

  ```ts
  import { normalizeFolders } from "@/lib/normalize"
  ```

  Also update the default `db.select` mock to include `.where().get()` — the auto-run chain calls `.select().from().where().get()` after every `library-sync`/`library-resync` success, so without this the existing tests will throw `TypeError: where is not a function`:

  ```ts
  vi.mock("@/lib/db", () => ({
    db: {
      update: vi.fn(() => ({
        set: vi.fn(() => ({
          where: vi.fn(() => ({
            run: vi.fn(),
          })),
        })),
      })),
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          all: vi.fn(() => []),
          where: vi.fn(() => ({
            get: vi.fn(() => ({ runAfterLibrarySync: 0 })),
          })),
        })),
      })),
    },
  }))
  ```

  This default returns `runAfterLibrarySync: 0` so existing tests don't inadvertently trigger the normalize chain.

- [ ] **Step 4: Write failing test for auto-run chain**

  Add to `lib/__tests__/scheduler.test.ts`:

  ```ts
  describe("runTask — normalize-folders auto-run after library-sync", () => {
    it("fires normalize-folders when runAfterLibrarySync is set", async () => {
      vi.mocked(syncAllFolders).mockResolvedValue(undefined as any)
      vi.mocked(normalizeFolders).mockResolvedValue(undefined as any)

      // Mock db.select for the auto-run check: return { runAfterLibrarySync: 1 }
      const { db } = await import("@/lib/db")
      vi.mocked(db.select).mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            get: vi.fn().mockReturnValue({ runAfterLibrarySync: 1 }),
          }),
        }),
      } as any)

      await runTask("library-sync")
      // normalize-folders is fired with void — flush microtask queue
      await new Promise(process.nextTick)
      expect(normalizeFolders).toHaveBeenCalled()
    })

    it("does not fire normalize-folders when runAfterLibrarySync is 0", async () => {
      vi.mocked(syncAllFolders).mockResolvedValue(undefined as any)
      vi.mocked(normalizeFolders).mockResolvedValue(undefined as any)

      const { db } = await import("@/lib/db")
      vi.mocked(db.select).mockReturnValueOnce({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            get: vi.fn().mockReturnValue({ runAfterLibrarySync: 0 }),
          }),
        }),
      } as any)

      await runTask("library-sync")
      await new Promise(process.nextTick)
      expect(normalizeFolders).not.toHaveBeenCalled()
    })
  })
  ```

- [ ] **Step 5: Run tests to confirm new tests fail**

  ```bash
  npx vitest run lib/__tests__/scheduler.test.ts
  ```

  Expected: new auto-run tests fail; existing tests pass.

- [ ] **Step 6: Run all tests to confirm passing after scheduler change**

  ```bash
  npx vitest run
  ```

  Expected: all tests pass.

- [ ] **Step 7: Typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: 0 errors.

- [ ] **Step 8: Commit**

  ```bash
  git add lib/scheduler.ts lib/__tests__/scheduler.test.ts
  git commit -m "feat: register normalize-folders in scheduler with mutex group and auto-run chain"
  ```

---

## Task 5: UI — MaintenanceCard with auto-run checkbox

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Modify: `app/schedule/page.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:shadcn`
  - `superpowers:tanstack-query`

- [ ] **Step 2: Update imports in `app/schedule/page.tsx`**

  Add `Wrench` to the lucide-react import:

  ```ts
  import { ..., Wrench } from "lucide-react"
  ```

  Add `Checkbox` to the ui imports:

  ```ts
  import { Checkbox } from "@/components/ui/checkbox"
  ```

- [ ] **Step 3: Replace `ImageCacheSkeleton` with `MaintenanceSkeleton`**

  Replace the `ImageCacheSkeleton` component with `MaintenanceSkeleton`:

  ```tsx
  function MaintenanceSkeleton() {
    return (
      <SkeletonCard>
        <TaskSectionSkeleton />
        <Separator />
        <TaskSectionSkeleton />
      </SkeletonCard>
    )
  }
  ```

- [ ] **Step 4: Add `extraControls` prop to `TaskSection`**

  Update `TaskSectionProps` to add the optional prop:

  ```ts
  type TaskSectionProps = {
    task: ScheduledTaskResponse
    icon: React.ElementType
    description: string
    isCancelling: boolean
    onRun: (id: string) => void
    onCancel: (id: string) => void
    onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string; runAfterLibrarySync?: boolean }) => void
    extraControls?: React.ReactNode
  }
  ```

  In the `TaskSection` function signature, destructure `extraControls`:

  ```tsx
  function TaskSection({
    task, icon: Icon, description,
    isCancelling, onRun, onCancel, onPatch, extraControls,
  }: TaskSectionProps) {
  ```

  Render `extraControls` between the schedule-picker row and the bottom run-times row. After the closing `</div>` of the schedule picker block, add:

  ```tsx
      {extraControls}
  ```

- [ ] **Step 5: Add `"normalize-folders"` to `SYNC_DESCRIPTIONS`**

  ```ts
  "normalize-folders": "Rename and merge poster directories to match Plex canonical names. Renames mismatched single entries and merges duplicates that resolve to the same TMDB ID.",
  ```

- [ ] **Step 6: Replace `ClearThumbnailsCard` with `MaintenanceCard`**

  Remove the `ClearThumbnailsCard` component entirely and replace it with `MaintenanceCard`:

  ```tsx
  function MaintenanceCard({
    normalizeTask,
    clearTask,
    isCancelling,
    cancelVariables,
    onRun,
    onCancel,
    onPatch,
  }: {
    normalizeTask: ScheduledTaskResponse
    clearTask: ScheduledTaskResponse
    isCancelling: boolean
    cancelVariables: string | undefined
    onRun: (id: string) => void
    onCancel: (id: string) => void
    onPatch: (id: string, patch: { enabled?: boolean; cronExpr?: string; runAfterLibrarySync?: boolean }) => void
  }) {
    return (
      <TaskCard icon={Wrench} title="Maintenance">
        <TaskSection
          task={normalizeTask}
          icon={RefreshCw}
          description={SYNC_DESCRIPTIONS["normalize-folders"]!}
          isCancelling={isCancelling && cancelVariables === normalizeTask.id}
          onRun={onRun}
          onCancel={onCancel}
          onPatch={onPatch}
          extraControls={
            <div className="flex items-center gap-2">
              <Checkbox
                id="normalize-auto-run"
                checked={normalizeTask.runAfterLibrarySync === 1}
                onCheckedChange={(checked) =>
                  onPatch(normalizeTask.id, { runAfterLibrarySync: !!checked })
                }
              />
              <label htmlFor="normalize-auto-run" className="text-xs text-muted-foreground cursor-pointer">
                Auto-run after library sync
              </label>
            </div>
          }
        />
        <Separator />
        <TaskSection
          task={clearTask}
          icon={Trash2}
          description="Delete all cached WebP thumbnails. They will be regenerated automatically on next view."
          isCancelling={isCancelling && cancelVariables === clearTask.id}
          onRun={onRun}
          onCancel={onCancel}
          onPatch={onPatch}
        />
      </TaskCard>
    )
  }
  ```

- [ ] **Step 7: Widen `patchMutation` type and update page component**

  In the `patchMutation` definition, widen the `patch` type:

  ```ts
  const patchMutation = useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: { enabled?: boolean; cronExpr?: string; runAfterLibrarySync?: boolean } }) => {
  ```

  In the `SchedulePage` component, add `normalizeTask` lookup alongside the existing lookups:

  ```ts
  const normalizeTask = tasks.find((t) => t.id === "normalize-folders")
  ```

- [ ] **Step 8: Update the render tree**

  In the loaded view, replace:

  ```tsx
  {clearTask && (
    <ClearThumbnailsCard
      task={clearTask}
      isCancelling={cancelMutation.isPending && cancelMutation.variables === clearTask.id}
      onRun={(id) => runNowMutation.mutate(id)}
      onCancel={(id) => cancelMutation.mutate(id)}
      onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
    />
  )}
  ```

  With:

  ```tsx
  {normalizeTask && clearTask && (
    <MaintenanceCard
      normalizeTask={normalizeTask}
      clearTask={clearTask}
      isCancelling={cancelMutation.isPending}
      cancelVariables={cancelMutation.variables}
      onRun={(id) => runNowMutation.mutate(id)}
      onCancel={(id) => cancelMutation.mutate(id)}
      onPatch={(id, patch) => patchMutation.mutate({ id, patch })}
    />
  )}
  ```

  In the loading skeleton section, replace `<ImageCacheSkeleton />` with `<MaintenanceSkeleton />`.

- [ ] **Step 9: Typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: 0 errors.

- [ ] **Step 10: Run all tests**

  ```bash
  npx vitest run
  ```

  Expected: all pass.

- [ ] **Step 11: Commit**

  ```bash
  git add app/schedule/page.tsx
  git commit -m "feat: replace ClearThumbnailsCard with MaintenanceCard including normalize-folders auto-run toggle"
  ```
