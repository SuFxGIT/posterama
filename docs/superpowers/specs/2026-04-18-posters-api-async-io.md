# Posters API — Async I/O Optimisation

**Date:** 2026-04-18

---

## Problem

`GET /api/asset-folders/[id]/posters` is the bottleneck that makes large folders take 17+ seconds to load. Root cause: for every subdirectory the route calls `existsSync` (up to 4× to check for `poster.jpg/jpeg/png/webp`) plus `statSync` — all synchronous, blocking the Node.js event loop. With thousands of folders, this is thousands of synchronous I/O calls in a row. Since collections and matches queries (each ~40–180ms actual work) share the same event loop, they also wait behind the frozen event loop, so they show 18.4s in logs despite doing almost nothing.

**Observed times (thousands-of-items folder):**
| Route | Real work | Observed |
|-------|-----------|---------|
| `/posters` | 17.3s (I/O) | 18.4s |
| `/matches` | 178ms | 18.4s |
| `/collections` | 42ms | 18.4s |

---

## Solution

Two complementary changes to `app/api/asset-folders/[id]/posters/route.ts`, no client changes required:

### A — Async filesystem

Replace all synchronous `fs` calls with `fs/promises` equivalents and parallelize per-directory work with `Promise.all`. This releases the event loop between I/O calls so other requests (matches, collections, thumbnails) can be served concurrently.

Before (blocking loop):
```
for each dir:
  existsSync(poster.jpg)   ← blocks event loop
  existsSync(poster.jpeg)  ← blocks event loop
  ...
  statSync(...)            ← blocks event loop
```

After (concurrent async):
```
await Promise.all(entries.map(async dir => {
  const posterFile = await findPosterFile(dir)   ← non-blocking
  const mtime = await stat(...)                  ← non-blocking
}))
```

### B — Fewer syscalls per entry via stat-first

`stat()` returns both **existence** and **mtime** in a single syscall. Instead of probing with `existsSync` (existence only) and then calling `statSync` separately for mtime, try `stat(subdir/poster.jpg)` — if it succeeds we have both `posterFile` and `mtime` in one call. Only fall through to the next candidate on ENOENT.

| | Common case (poster.jpg) | Worst case (no poster) |
|---|---|---|
| Original (sync) | 2 blocking calls | 5 blocking calls |
| readdir-per-subdir | 2 async calls | 2 async calls |
| **stat-first (chosen)** | **1 async call** | 5 async calls |

For the overwhelming majority of Plex/Jellyfin libraries where `poster.jpg` is the standard filename, this is strictly optimal. The worst case (no poster at all) is rare and still async.

> **Note on season files** (`Season01.jpg`, `Season02.png`, etc.): these are served by a separate route (`/thumb/[title]/season/[n]`) and are irrelevant here. `hasPoster` refers only to the main `poster.*` file.

---

## Affected Files

| File | Change |
|------|--------|
| `app/api/asset-folders/[id]/posters/route.ts` | Rewrite body using `fs/promises`, `Promise.all`, stat-first poster detection |

No schema changes. No client changes. No new dependencies.

---

## Implementation Detail

### Route changes

1. Import `{ readdir, stat }` from `"fs/promises"` in place of `readdirSync`, `existsSync`, `statSync` from `"fs"`.
2. Change the outer `readdirSync(folder.path, ...)` to `await readdir(folder.path, { withFileTypes: true })`.
3. Build match/collection maps from DB (synchronous Drizzle — this is fine, SQLite calls are fast).
4. Replace the `.map(...)` on entries with a `Promise.all` of async mappers:

```ts
const posters = (
  await Promise.all(
    entries
      .filter((e) => e.isDirectory())
      .map(async (e): Promise<PosterItem | null> => {
        const dirPath = join(folder.path, e.name)
        let posterFile: string | undefined
        let mtime: number

        // stat-first: one call gives both existence + mtime
        for (const name of POSTER_FILENAMES) {
          try {
            mtime = (await stat(join(dirPath, name))).mtimeMs
            posterFile = name
            break
          } catch {
            // ENOENT — try next candidate
          }
        }
        // fallback: directory mtime when no poster file found
        if (posterFile === undefined) {
          try {
            mtime = (await stat(dirPath)).mtimeMs
          } catch {
            return null  // directory disappeared between outer readdir and now
          }
        }

        // ... rest of field mapping (unchanged business logic)
      })
  )
).filter((p): p is PosterItem => p !== null)
```

5. The outer `GET` handler is already `async` — no change needed.
6. All existing business logic (match map, collection set, display title derivation, sorting) is unchanged.

### Error handling

- Each `stat` call inside the mapper is wrapped in try/catch. ENOENT on all poster candidates → fall through to directory stat.
- If the directory itself disappears (race condition), return `null` from the mapper and filter it out after `Promise.all`.
- Top-level `catch` already present — keep it.

---

## Testing

- Manual verification: reload a large folder — initial load should drop from 17s → <2s. Collections/matches queries should respond in <500ms concurrently.
- Existing route tests: check no sync `fs` imports remain.
- No new test file needed — pure performance refactor with unchanged external behaviour and return shape.

---

## Non-Goals

- Pagination (deferred — A+B may be sufficient).
- Streaming/SSE (adds client complexity without clear need yet).
- Caching posters to DB (separate concern — sync job already maintains `posterMatches`).
