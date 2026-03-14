# Structured Logging — Design Spec

**Date:** 2026-03-14
**Status:** Complete

---

## Overview

Add structured server-side logging to Posterama using **pino**. Logs go to stdout (Docker-native). Development output is human-readable via `pino-pretty`; production output is JSON. Scope covers errors and key operational events — not every HTTP request.

---

## Library

| Package | Role |
|---------|------|
| `pino` | Core logger — structured JSON, log levels, low overhead |
| `pino-pretty` | Dev transport — coloured human-readable output |

`pino` is the industry standard for Next.js server-side logging. It has lower overhead than Winston, native JSON output, and a built-in pretty transport activated by environment.

---

## Logger module — `lib/logger.ts`

A single exported pino instance. No wrapper class, no abstraction — just `import { logger } from "@/lib/logger"` and call it.

```ts
import pino from "pino"

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "production" ? "info" : "debug"),
  ...(process.env.NODE_ENV !== "production" && {
    transport: { target: "pino-pretty", options: { colorize: true } },
  }),
})
```

- **Production:** JSON to stdout, level `info`
- **Development:** Coloured pretty output, level `debug`
- **Override:** `LOG_LEVEL` env var overrides the default at runtime

**Security constraint:** Never pass settings objects or raw error objects that might contain Plex tokens or API keys as log fields. Log only safe scalar fields (`id`, `label`, `path`, `folderId`, `title`, counts). The registered folder `path` is intentionally logged on creation as it is the primary identifier users need to verify.

---

## Bare catch clauses

Several routes use bare `catch` with no binding (e.g. `} catch {`). Before `err.message` can be logged, these must be changed to `catch (err)`. Each affected catch block is called out in the call sites below.

**Error field convention:** Always pass `err: err instanceof Error ? err.message : String(err)` — never pass the raw `Error` object, which could expose internal stack traces in production JSON output.

---

## Log call sites

### `app/api/asset-folders/route.ts` — `POST`
```
info  { msg: "asset_folder_created", id, label, path }
error { msg: "asset_folder_create_failed", err: err instanceof Error ? err.message : String(err) }
```
The outer `catch (err)` already has a binding — no change needed to the catch clause.

The `GET` handler's bare catch is intentionally not logged — a DB read failure on a list endpoint is an infrastructure-level error with no operational context to add beyond the HTTP 500 already returned to the client.

### `app/api/asset-folders/[id]/route.ts` — `PATCH` / `DELETE`
```
info  { msg: "asset_folder_updated", id }
info  { msg: "asset_folder_deleted", id }
error { msg: "asset_folder_update_failed", err: err instanceof Error ? err.message : String(err) }
error { msg: "asset_folder_delete_failed", err: err instanceof Error ? err.message : String(err) }
```
Outer catch clauses must be changed from bare `catch` to `catch (err)`.

### `app/api/asset-folders/[id]/thumb/[title]/route.ts` — `GET`
```
debug { msg: "thumb_generated", folderId: id, title: decodedTitle }
error { msg: "thumb_generate_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err) }
```
Inner catch must be changed from bare `catch` to `catch (err)`.
`thumb_generated` fires on both first-generation and cache-invalidation regeneration (source file newer than cache) — no distinction between cases is needed for diagnostics.
(Cache hits are not logged — too chatty for a media browser)

### `app/api/asset-folders/[id]/posters/[title]/route.ts` — `DELETE`
```
info  { msg: "poster_deleted", folderId: id, title: decodedTitle }
error { msg: "poster_delete_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err) }
```
Outer catch must be changed from bare `catch` to `catch (err)`.

### `app/api/asset-folders/[id]/create-from-plex/route.ts` — `POST`
```
info  { msg: "plex_sync_started", folderId: id }
info  { msg: "plex_sync_completed", folderId: id, created, skipped }
error { msg: "plex_sync_failed", folderId: id, err: err instanceof Error ? err.message : String(err) }
```
Outer `catch (err)` already has a binding.
`plex_sync_started` is emitted after all validation guards pass (folder exists, library keys assigned, Plex configured) — immediately before the first `fetchAllItems` call.

### `app/api/asset-folders/[id]/clean-empty/route.ts` — `POST`
```
info  { msg: "clean_empty_completed", folderId: id, deleted }
error { msg: "clean_empty_failed", folderId: id, err: err instanceof Error ? err.message : String(err) }
```
Outer catch must be changed from bare `catch` to `catch (err)`.
Both `readdirSync` failures (asset folder path missing) and `rmSync` failures mid-loop are intentionally collapsed into the single `clean_empty_failed` log — the error message distinguishes them at runtime.

### `app/api/maintenance/clear-cache/route.ts` — `POST`

This route has three catch scopes:

1. **Inner — `readdirSync` fails** (THUMBS_DIR doesn't exist yet): currently returns `{ deleted: 0 }` silently. Add `debug` log — this is a normal startup state, not an error:
   ```
   debug { msg: "cache_clear_thumbs_dir_missing" }
   ```
   Catch clause stays bare (no `err` binding needed since we don't log the error object).

2. **Per-file loop — `unlinkSync` fails**: currently skips silently. Add `warn` log — partial failure worth noting:
   ```
   warn  { msg: "cache_clear_file_skipped", file: entry, err: err instanceof Error ? err.message : String(err) }
   ```
   Per-file catch must be changed from bare `catch` to `catch (err)`.

3. **Outer catch — unexpected error**:
   ```
   error { msg: "cache_clear_failed", err: err instanceof Error ? err.message : String(err) }
   ```
   Outer catch must be changed from bare `catch` to `catch (err)`.

---

## What is NOT logged

- Every HTTP request/response (out of scope — user chose B not C)
- Plex tokens, API keys, or any settings fields
- Thumbnail cache hits (too high frequency, no diagnostic value)
- 404s from missing poster/thumb files (normal expected state)
- 4xx validation errors returned to the client (client errors, not server errors)

---

## Environment variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `LOG_LEVEL` | `info` (prod) / `debug` (dev) | Override log level at runtime |

No changes to `docker-compose.dev.yml` required — `LOG_LEVEL` is optional.

---

## Files changed

| File | Change |
|------|--------|
| `package.json` | Add `pino`, `pino-pretty` |
| `lib/logger.ts` | New — pino singleton |
| `app/api/asset-folders/route.ts` | Add info/error log calls |
| `app/api/asset-folders/[id]/route.ts` | Bare catches → `catch (err)`; add info/error log calls |
| `app/api/asset-folders/[id]/thumb/[title]/route.ts` | Inner catch → `catch (err)`; add debug/error log calls |
| `app/api/asset-folders/[id]/posters/[title]/route.ts` | Outer catch → `catch (err)`; add info/error log calls |
| `app/api/asset-folders/[id]/create-from-plex/route.ts` | Add info/error log calls |
| `app/api/asset-folders/[id]/clean-empty/route.ts` | Outer catch → `catch (err)`; add info/error log calls |
| `app/api/maintenance/clear-cache/route.ts` | Per-file/outer catches → `catch (err)`; add debug/warn/error log calls |

---

## Success criteria

1. `npm run typecheck` passes
2. `npm run lint` passes
3. In development, running the app shows coloured log lines in the terminal
4. In production (`NODE_ENV=production`), log output is valid JSON with `level`, `time`, `msg`, and context fields
5. No Plex tokens, API keys, or sensitive settings fields appear in any log line (registered folder `path` is explicitly allowed on `asset_folder_created`)
