# Server Timezone Display

**Date:** 2026-04-22
**Status:** Approved

## Problem

The `TZ` environment variable is set in `docker-compose.dev.yml` (e.g. `TZ=Asia/Kuwait`). The server's cron scheduler and `computeNextRun` both respect it, so "Daily at 3 AM" fires at 3 AM in the container's timezone. But the schedule page's "Next run" display uses `date-fns` `format()` which renders in **browser** local time — causing a mismatch when the browser's timezone differs from the server's.

## Goal

All absolute timestamps displayed in the UI must reflect the server's timezone, regardless of where the browser is running.

## Scope

**In scope:**
- Next run time on the Schedule page (the only current absolute timestamp display)
- Infrastructure to make future absolute displays trivial to add

**Out of scope:**
- Relative timestamps (`formatDistanceToNow` — timezone-agnostic, no change needed)
- Server-side date arithmetic in `lib/plex-watcher.ts`, `lib/scheduler.ts` etc. (already correct)
- Logging — pino-pretty reads `TZ` from the process environment automatically; no code change needed

## Approach

**Approach B: `/api/config` endpoint + shared hook**

One `GET /api/config` route exposes server-side configuration the UI needs. A `useServerTimezone()` hook fetches it once with `staleTime: Infinity`. A shared `formatAbsolute()` utility wraps `date-fns-tz`'s `formatInTimeZone`.

## Architecture

```
process.env.TZ (set in Docker)
    ↓
GET /api/config → { timezone: "Asia/Kuwait" }
    ↓  (fetched once, staleTime: Infinity, falls back to "UTC" while loading)
useServerTimezone() → "Asia/Kuwait"
    ↓
formatAbsolute(isoString, timezone, pattern?) → "Wed, Apr 22, 3:00 AM"
```

## New Files

### `app/api/config/route.ts`

```ts
export async function GET() {
  return NextResponse.json({ timezone: process.env.TZ ?? "UTC" })
}
```

Type exported: `export type ServerConfig = { timezone: string }`.

### `hooks/use-server-timezone.ts`

TanStack Query hook:
- `queryKey: ["server-config"]`
- `staleTime: Infinity` — fetched once per app session
- Returns `data?.timezone ?? "UTC"` — callers always get a valid IANA timezone string; `"UTC"` is the safe fallback while loading or if the env var is unset

### `lib/format-date.ts`

Pure utility — no server-only imports, safe for client and server use.

```ts
import { formatInTimeZone } from "date-fns-tz"

export function formatAbsolute(
  date: Date | string | number,
  timezone: string,
  pattern = "EEE, MMM d, h:mm aa"
): string {
  return formatInTimeZone(date, timezone, pattern)
}
```

## Changed Files

### Schedule API routes — revert `serverTimezone`

`app/api/schedule/route.ts`, `app/api/schedule/[id]/route.ts`, `app/api/schedule/[id]/run/route.ts`:
- Remove `serverTimezone` field from `ScheduledTaskResponse` type and all three response objects
- This was Approach A plumbing added speculatively before the design was finalised

### `app/schedule/page.tsx`

- Import `useServerTimezone` and `formatAbsolute`
- Remove `format` from `date-fns` import (no longer used for absolute dates)
- Replace `formatNextRun`:
  ```ts
  // Before
  function formatNextRun(nextRun: string | null): string {
    if (!nextRun) return "—"
    return format(new Date(nextRun), "EEE, MMM d, h:mm aa")
  }

  // After: timezone passed in from useServerTimezone()
  // formatAbsolute(nextRun, timezone) called directly at the call site
  ```
- Call `useServerTimezone()` in the page component, thread `timezone` down to the render site

## What Does Not Change

- `formatDistanceToNow` calls in `app/repositories/page.tsx`, `components/poster-info-dialog.tsx`, `app/schedule/page.tsx` — relative, timezone-agnostic
- All `Date.now()` / `unixepoch()` storage in the DB — always UTC ms, correct
- `lib/plex-watcher.ts` — server-side, date arithmetic on Unix windows, not display
- pino logging timestamps — pino-pretty already reads `TZ` from the process environment

## Data Flow Notes

- `computeNextRun` returns a UTC ISO string (`toISOString()`). `formatInTimeZone` correctly converts it to the target timezone for display.
- `date-fns-tz` is already installed (`npm install date-fns-tz` completed).
- `staleTime: Infinity` is appropriate because `TZ` cannot change without a container restart, which also reloads the page.

## Testing

- Typecheck: `npm run typecheck`
- Manual: set `TZ=Asia/Kuwait`, schedule "Daily at 3 AM", verify Next run shows `3:00 AM` not `6:00 AM`
- No new unit tests needed — `formatAbsolute` is a pure one-liner wrapper over a well-tested library function
