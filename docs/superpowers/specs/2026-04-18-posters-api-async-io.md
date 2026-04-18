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

### B — Fewer syscalls per entry

Instead of calling `existsSync` once per poster filename candidate (up to 4 calls), call `readdir` on the subdirectory once and scan the in-memory result array. This cuts per-entry filesystem calls from up to 4 down to 1.

Before: up to 4 × `existsSync` per directory
After: 1 × `readdir` per directory + in-memory `.find()`

---

## Affected Files

| File | Change |
|------|--------|
| `app/api/asset-folders/[id]/posters/route.ts` | Rewrite body using `fs/promises`, `Promise.all`, single `readdir` per subdir |

No schema changes. No client changes. No new dependencies.

---

## Implementation Detail

### Route changes

1. Import `readdir`, `stat` from `"fs/promises"` in place of `readdirSync`, `existsSync`, `statSync` from `"fs"`.
2. Change the outer `readdirSync(folder.path, ...)` to `await readdir(folder.path, { withFileTypes: true })`.
3. Build match/collection maps from DB (synchronous Drizzle — this is fine, SQLite calls are fast).
4. Replace the `.map(...)` on entries with:
   ```ts
   const posters = await Promise.all(
     entries
       .filter((e) => e.isDirectory())
       .map(async (e) => {
         // single readdir instead of 4× existsSync
         let files: string[] = []
         try { files = await readdir(join(folder.path, e.name)) } catch { /* ignore */ }
         const posterFile = POSTER_FILENAMES.find((n) => files.includes(n))
         const mtime = posterFile
           ? (await stat(join(folder.path, e.name, posterFile))).mtimeMs
           : (await stat(join(folder.path, e.name))).mtimeMs
         // ... rest of field mapping (unchanged logic)
       })
   )
   ```
5. Make the outer `GET` handler `async` (it already is).
6. Keep all existing business logic (match map, collection set, display title derivation, sorting).

### Error handling

- Wrap the `readdir` of each subdirectory in try/catch — if a subdirectory becomes inaccessible between the outer `readdir` and the inner one, skip it silently (return `null` from the mapper, filter nulls after `Promise.all`).
- Top-level `catch` already present — keep it.

---

## Testing

- Existing unit tests for the route: check that none import `fs` sync functions after the change.
- Manual verification: reload a large folder page — initial load should drop from 17s → 1–3s. collections/matches queries should respond in <1s.
- No new test file needed — this is a pure performance refactor with unchanged external behaviour.

---

## Non-Goals

- Pagination (deferred — A+B may be sufficient).
- Streaming/SSE (adds client complexity without clear need yet).
- Caching posters to DB (separate concern — sync job already maintains `posterMatches`).
