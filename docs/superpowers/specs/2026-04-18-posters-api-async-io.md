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

### B — Fewer syscalls per entry via readdir-per-subdir

Instead of probing each poster filename candidate with `existsSync` (up to 4 calls), call `readdir` on the subdirectory once and scan the in-memory result. Then call `stat` once for mtime on the poster file (or the directory as fallback). This gives a **consistent 2 async calls per directory** regardless of whether a poster exists.

| | Poster exists (`poster.jpg`) | No poster (empty / new folder) |
|---|---|---|
| Original (sync) | 2 blocking calls | 5 blocking calls |
| **readdir-per-subdir (chosen)** | **2 async calls** | **2 async calls** |
| stat-first (rejected) | 1 async call | 5 async calls |

**Why not stat-first?** `stat-first` is optimal when nearly every directory has a poster, but "no poster" is a common and legitimate case — users often create an asset folder full of empty movie directories to start authoring new posters. In that case stat-first degrades to 5 calls per directory (4 ENOENT + 1 dir stat). `readdir` stays at 2 calls in all cases.

> **Note on season files** (`Season01.jpg`, `Season02.png`, etc.): these are served by a separate route (`/thumb/[title]/season/[n]`) and are irrelevant here. `hasPoster` refers only to the main `poster.*` file, but the in-memory `.find()` on the readdir result means season files are simply ignored at zero extra cost.

---

## Affected Files

| File | Change |
|------|--------|
| `app/api/asset-folders/[id]/posters/route.ts` | Rewrite body using `fs/promises`, `Promise.all`, readdir-per-subdir poster detection |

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

        // 1 readdir to get file list; find poster in-memory
        let files: string[] = []
        try { files = await readdir(dirPath) } catch { return null }
        const posterFile = POSTER_FILENAMES.find((n) => files.includes(n))

        // 1 stat for mtime — on poster file if present, directory otherwise
        const statTarget = posterFile ? join(dirPath, posterFile) : dirPath
        const mtime = (await stat(statTarget)).mtimeMs

        // ... rest of field mapping (unchanged business logic)
      })
  )
).filter((p): p is PosterItem => p !== null)
```

5. The outer `GET` handler is already `async` — no change needed.
6. All existing business logic (match map, collection set, display title derivation, sorting) is unchanged.

### Error handling

- `readdir` on each subdirectory is wrapped in try/catch — if the directory disappears between the outer `readdir` and the inner one, return `null` and filter it out after `Promise.all`.
- `stat` on the poster file or directory is not caught separately — if it throws after `readdir` succeeded, the outer `catch` in `GET` handles it.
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
