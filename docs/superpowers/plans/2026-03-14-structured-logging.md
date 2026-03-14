# Structured Logging Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add structured server-side logging to Posterama using pino — errors and key operational events, stdout-only, JSON in production, pretty-printed in development.

**Architecture:** A single exported `logger` singleton in `lib/logger.ts` is imported by API routes directly. No wrapper class. Production logs are JSON to stdout (Docker-native). Development logs use `pino-pretty` for human-readable coloured output. Bare `catch` clauses that need to log errors are upgraded to `catch (err)` before log calls are added.

**Tech Stack:** pino, pino-pretty, Next.js 16 App Router (Node.js runtime, server-side only)

**Spec:** `docs/superpowers/specs/2026-03-14-structured-logging-design.md`

---

## Chunk 1: Dependencies + Logger Module

### Task 1: Install pino and pino-pretty

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Install packages**

```bash
npm install pino pino-pretty
```

Expected: Both packages appear in `dependencies` in `package.json`. (pino-pretty is a runtime dep, not devDep — the Next.js server process imports it via the transport target string.)

- [ ] **Step 2: Verify typecheck still passes**

```bash
npm run typecheck
```

Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: add pino and pino-pretty dependencies"
```

---

### Task 2: Create the logger singleton

**Files:**
- Create: `lib/logger.ts`

- [ ] **Step 1: Create `lib/logger.ts`**

```ts
import pino from "pino"

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "production" ? "info" : "debug"),
  ...(process.env.NODE_ENV !== "production" && {
    transport: { target: "pino-pretty", options: { colorize: true } },
  }),
})
```

- [ ] **Step 2: Run typecheck**

```bash
npm run typecheck
```

Expected: No errors.

- [ ] **Step 3: Run lint**

```bash
npm run lint
```

Expected: No errors.

- [ ] **Step 4: Commit**

```bash
git add lib/logger.ts
git commit -m "feat: add pino logger singleton to lib/logger.ts"
```

---

## Chunk 2: API Route Log Calls

### Task 3: `app/api/asset-folders/route.ts` — POST

**Files:**
- Modify: `app/api/asset-folders/route.ts`

Current state: outer `catch (err)` already has a binding. GET bare catch is intentionally not logged.

- [ ] **Step 1: Add logger import**

Add after the existing imports (after line 9):

```ts
import { logger } from "@/lib/logger"
```

- [ ] **Step 2: Add info log on success**

Inside the POST handler, after `return NextResponse.json(folder, { status: 201 })` is the return — add the log immediately before it:

```ts
    logger.info({ msg: "asset_folder_created", id: folder.id, label: folder.label, path: folder.path })
    return NextResponse.json(folder, { status: 201 })
```

- [ ] **Step 3: Add error log in catch**

In the outer `catch (err)` block, add the error log as the first line of the catch body:

```ts
  } catch (err) {
    logger.error({ msg: "asset_folder_create_failed", err: err instanceof Error ? err.message : String(err) })
    // Roll back the directory if the DB insert failed
    if (createdDir) await rm(createdDir, { recursive: true, force: true }).catch(() => {})
    ...
```

- [ ] **Step 4: Typecheck and lint**

```bash
npm run typecheck && npm run lint
```

Expected: No errors.

- [ ] **Step 5: Commit**

```bash
git add app/api/asset-folders/route.ts
git commit -m "feat: add structured logging to POST /api/asset-folders"
```

---

### Task 4: `app/api/asset-folders/[id]/route.ts` — PATCH / DELETE

**Files:**
- Modify: `app/api/asset-folders/[id]/route.ts`

Both PATCH (line 41) and DELETE (line 63) use bare `catch {}`.

- [ ] **Step 1: Add logger import**

Add after the existing imports (after line 6):

```ts
import { logger } from "@/lib/logger"
```

- [ ] **Step 2: Add PATCH success log + fix bare catch**

Replace the PATCH `catch` block and add success log:

```ts
    logger.info({ msg: "asset_folder_updated", id })
    return NextResponse.json(folder)
  } catch (err) {
    logger.error({ msg: "asset_folder_update_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to update asset folder" }, { status: 500 })
  }
```

(The `logger.info` line goes immediately before the `return NextResponse.json(folder)` on what is currently line 40.)

- [ ] **Step 3: Add DELETE success log + fix bare catch**

Replace the DELETE `catch` block and add success log:

```ts
    logger.info({ msg: "asset_folder_deleted", id })
    return NextResponse.json({ success: true })
  } catch (err) {
    logger.error({ msg: "asset_folder_delete_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to delete asset folder" }, { status: 500 })
  }
```

(The `logger.info` line goes immediately before the `return NextResponse.json({ success: true })` on what is currently line 62.)

- [ ] **Step 4: Typecheck and lint**

```bash
npm run typecheck && npm run lint
```

Expected: No errors.

- [ ] **Step 5: Commit**

```bash
git add "app/api/asset-folders/[id]/route.ts"
git commit -m "feat: add structured logging to PATCH/DELETE /api/asset-folders/[id]"
```

---

### Task 5: `app/api/asset-folders/[id]/thumb/[title]/route.ts` — GET

**Files:**
- Modify: `app/api/asset-folders/[id]/thumb/[title]/route.ts`

Inner catch (line 52) is bare `catch {}`.

- [ ] **Step 1: Add logger import**

Add after the existing imports (after line 9):

```ts
import { logger } from "@/lib/logger"
```

- [ ] **Step 2: Fix inner catch and add debug/error logs**

Replace the inner try/catch block (lines 44–55):

```ts
  if (!cacheExists || sourceNewer) {
    try {
      mkdirSync(THUMBS_DIR, { recursive: true })
      const sharp = (await import("sharp")).default
      await sharp(sourcePath)
        .resize(THUMB_W, THUMB_H, { fit: "cover", position: "top" })
        .webp({ quality: THUMB_QUALITY })
        .toFile(cachePath)
      logger.debug({ msg: "thumb_generated", folderId: id, title: decodedTitle })
    } catch (err) {
      logger.error({ msg: "thumb_generate_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err) })
      return new NextResponse(null, { status: 500 })
    }
  }
```

- [ ] **Step 3: Typecheck and lint**

```bash
npm run typecheck && npm run lint
```

Expected: No errors.

- [ ] **Step 4: Commit**

```bash
git add "app/api/asset-folders/[id]/thumb/[title]/route.ts"
git commit -m "feat: add structured logging to GET /api/asset-folders/[id]/thumb/[title]"
```

---

### Task 6: `app/api/asset-folders/[id]/posters/[title]/route.ts` — DELETE

**Files:**
- Modify: `app/api/asset-folders/[id]/posters/[title]/route.ts`

Outer catch (line 36) is bare `catch {}`.

- [ ] **Step 1: Add logger import**

Add after the existing imports (after line 8):

```ts
import { logger } from "@/lib/logger"
```

- [ ] **Step 2: Fix outer catch and add info/error logs**

Replace the try/catch block (lines 28–41):

```ts
  try {
    rmSync(titleDir, { recursive: true, force: true })

    const hash = createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)
    const cachePath = join(THUMBS_DIR, `${id}_${hash}.webp`)
    if (existsSync(cachePath)) {
      rmSync(cachePath)
    }
    logger.info({ msg: "poster_deleted", folderId: id, title: decodedTitle })
  } catch (err) {
    logger.error({ msg: "poster_delete_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err) })
    return new NextResponse(null, { status: 500 })
  }

  return new NextResponse(null, { status: 204 })
```

- [ ] **Step 3: Typecheck and lint**

```bash
npm run typecheck && npm run lint
```

Expected: No errors.

- [ ] **Step 4: Commit**

```bash
git add "app/api/asset-folders/[id]/posters/[title]/route.ts"
git commit -m "feat: add structured logging to DELETE /api/asset-folders/[id]/posters/[title]"
```

---

### Task 7: `app/api/asset-folders/[id]/create-from-plex/route.ts` — POST

**Files:**
- Modify: `app/api/asset-folders/[id]/create-from-plex/route.ts`

Outer `catch (err)` already has a binding (line 121). `id` is currently declared inside the try block — hoist it above so the catch block can reference it. Log `plex_sync_started` after all validation guards pass, immediately before the Plex fetch loop.

- [ ] **Step 1: Add logger import**

Add after the existing imports (after line 7):

```ts
import { logger } from "@/lib/logger"
```

- [ ] **Step 2: Hoist `id` above the try block**

Change the POST handler opening from:

```ts
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
```

to:

```ts
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
```

- [ ] **Step 3: Add plex_sync_started log**

After the settings guard (after `return NextResponse.json({ error: "Plex not configured" }...)`), add the started log immediately before `const allNames`:

```ts
    logger.info({ msg: "plex_sync_started", folderId: id })

    // Collect all names from all assigned libraries
    const allNames: string[] = []
```

- [ ] **Step 4: Add plex_sync_completed log**

Add the completed log immediately before `return NextResponse.json({ created, skipped })`:

```ts
    logger.info({ msg: "plex_sync_completed", folderId: id, created, skipped })
    return NextResponse.json({ created, skipped })
```

- [ ] **Step 5: Add plex_sync_failed log in catch**

In the outer `catch (err)` block, add the error log as the first line:

```ts
  } catch (err) {
    logger.error({ msg: "plex_sync_failed", folderId: id, err: err instanceof Error ? err.message : String(err) })
    const message = err instanceof Error ? err.message : "Failed to create folders"
    return NextResponse.json({ error: message }, { status: 500 })
  }
```

- [ ] **Step 6: Typecheck and lint**

```bash
npm run typecheck && npm run lint
```

Expected: No errors.

- [ ] **Step 7: Commit**

```bash
git add "app/api/asset-folders/[id]/create-from-plex/route.ts"
git commit -m "feat: add structured logging to POST /api/asset-folders/[id]/create-from-plex"
```

---

### Task 8: `app/api/asset-folders/[id]/clean-empty/route.ts` — POST

**Files:**
- Modify: `app/api/asset-folders/[id]/clean-empty/route.ts`

Outer catch (line 30) is bare `catch {}`.

- [ ] **Step 1: Add logger import**

Add after the existing imports (after line 6):

```ts
import { logger } from "@/lib/logger"
```

- [ ] **Step 2: Add info/error logs and fix bare catch**

Replace the try/catch block (lines 12–32):

```ts
  try {
    const { id } = await params
    const folder = getAssetFolderById(id)

    if (!folder) {
      return NextResponse.json({ error: "Not found" }, { status: 404 })
    }

    const entries = readdirSync(folder.path, { withFileTypes: true })
    const emptyDirs = entries
      .filter((e) => e.isDirectory())
      .filter((e) => !POSTER_FILENAMES.some((name) => existsSync(join(folder.path, e.name, name))))

    for (const e of emptyDirs) {
      rmSync(join(folder.path, e.name), { recursive: true, force: true })
    }

    logger.info({ msg: "clean_empty_completed", folderId: id, deleted: emptyDirs.length })
    return NextResponse.json({ deleted: emptyDirs.length })
  } catch (err) {
    logger.error({ msg: "clean_empty_failed", folderId: id, err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to clean empty folders" }, { status: 500 })
  }
```

Note: `id` is destructured inside the try block so it may not be in scope at the catch. Destructure `id` at the top of the function (before the try) so it's available in the catch:

```ts
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    const folder = getAssetFolderById(id)
    ...
    logger.info({ msg: "clean_empty_completed", folderId: id, deleted: emptyDirs.length })
    return NextResponse.json({ deleted: emptyDirs.length })
  } catch (err) {
    logger.error({ msg: "clean_empty_failed", folderId: id, err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to clean empty folders" }, { status: 500 })
  }
}
```

- [ ] **Step 3: Typecheck and lint**

```bash
npm run typecheck && npm run lint
```

Expected: No errors.

- [ ] **Step 4: Commit**

```bash
git add "app/api/asset-folders/[id]/clean-empty/route.ts"
git commit -m "feat: add structured logging to POST /api/asset-folders/[id]/clean-empty"
```

---

### Task 9: `app/api/maintenance/clear-cache/route.ts` — POST

**Files:**
- Modify: `app/api/maintenance/clear-cache/route.ts`

Three catch scopes to handle (see spec). Inner bare catch at line 14 stays bare (no err needed). Per-file catch at line 26 needs `catch (err)`. Outer catch at line 32 needs `catch (err)`.

- [ ] **Step 1: Add logger import**

Add after the existing imports (after line 7):

```ts
import { logger } from "@/lib/logger"
```

- [ ] **Step 2: Replace entire POST handler**

```ts
export async function POST() {
  try {
    let entries: string[]
    try {
      entries = readdirSync(THUMBS_DIR)
    } catch {
      logger.debug({ msg: "cache_clear_thumbs_dir_missing" })
      return NextResponse.json({ deleted: 0 })
    }

    let deleted = 0
    for (const entry of entries) {
      const fullPath = join(THUMBS_DIR, entry)
      try {
        if (statSync(fullPath).isFile()) {
          unlinkSync(fullPath)
          deleted++
        }
      } catch (err) {
        logger.warn({ msg: "cache_clear_file_skipped", file: entry, err: err instanceof Error ? err.message : String(err) })
      }
    }

    return NextResponse.json({ deleted })
  } catch (err) {
    logger.error({ msg: "cache_clear_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Failed to clear cache" }, { status: 500 })
  }
}
```

- [ ] **Step 3: Typecheck and lint**

```bash
npm run typecheck && npm run lint
```

Expected: No errors.

- [ ] **Step 4: Commit**

```bash
git add app/api/maintenance/clear-cache/route.ts
git commit -m "feat: add structured logging to POST /api/maintenance/clear-cache"
```

---

## Chunk 3: Final Verification

### Task 10: Full verification pass

- [ ] **Step 1: Full typecheck**

```bash
npm run typecheck
```

Expected: Exit 0, no errors.

- [ ] **Step 2: Full lint**

```bash
npm run lint
```

Expected: Exit 0, no warnings or errors.

- [ ] **Step 3: Mark spec as complete**

Update `docs/superpowers/specs/2026-03-14-structured-logging-design.md` — change `**Status:** Draft` to `**Status:** Complete`.

```bash
git add docs/superpowers/specs/2026-03-14-structured-logging-design.md
git commit -m "docs: mark structured logging spec as complete"
```
