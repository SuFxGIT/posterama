# Create Empty Folders from Plex — Design Spec

**Date:** 2026-03-13  
**Status:** Draft

---

## Overview

Add the ability to create empty poster-folder stubs by fetching media titles from an assigned Plex library. Each title's parent directory name (derived from the file path stored in Plex) is used as the folder name, matching the existing `<Title (YEAR)>/poster.*` convention.

This feature spans three areas:
1. **Plex connection** — stored globally in settings (URL + token)
2. **Library assignment** — each asset folder can be linked to one or more Plex library section keys
3. **Create action** — a new per-asset-folder action that calls Plex, collects folder names, and creates them on disk

---

## Decisions

| Question | Decision |
|---|---|
| Where are Plex credentials stored? | Global settings (`plexUrl`, `plexToken`) |
| How are libraries assigned to asset folders? | Per-folder JSON column (`plexLibraryKeys`) |
| How is the folder name determined? | Parent directory of `Media[0].Part[0].file` in Plex response |
| What happens to duplicates / existing folders? | Silently skipped; only new folders created |
| Multiple library support? | Yes — an asset folder can have multiple Plex library keys |

---

## Data Model

### `settings` table — two new columns

| Column | Type | Notes |
|---|---|---|
| `plex_url` | `text` nullable | Base URL, e.g. `http://192.168.1.10:32400` |
| `plex_token` | `text` nullable | Plex auth token |

Requires a Drizzle migration: `0002_plex_settings.sql`

### `asset_folders` table — one new column

| Column | Type | Notes |
|---|---|---|
| `plex_library_keys` | `text` nullable | JSON array of Plex section keys, e.g. `'["1","3"]'`. Null = no assignment. |

Requires a Drizzle migration: `0003_asset_folder_plex.sql`

**Schema changes in `lib/schema.ts`:**
- Add `plexUrl` and `plexToken` to `settings` table  
- Add `plexLibraryKeys` to `assetFolders` table  
- Extend `updateSettingsSchema` validator in `lib/validators.ts`

**Skills used:** `drizzle-orm`

---

## API Routes

### Extend existing: `PATCH /api/settings`

Accept and persist two new optional fields: `plexUrl`, `plexToken`.

**Skills used:** `nextjs-app-router-fundamentals`

---

### New: `POST /api/integrations/plex/test`

Test the Plex connection using provided (not necessarily saved) credentials.

**Route file:** `app/api/integrations/plex/test/route.ts` (static route — takes priority over the existing `app/api/integrations/[name]/test/route.ts` dynamic route in Next.js App Router).

**Request body:**
```json
{ "url": "http://...", "token": "..." }
```

This is a different body shape from the existing dynamic `[name]/test` handler (`{ key: string }`), so extending the dynamic handler is not appropriate.

**Logic:**
1. Validate body (both fields required, non-empty)
2. Fetch `GET {url}/identity` with `X-Plex-Token: {token}`, `Accept: application/json`  
   (using the Plex skill reference: `/identity` returns server identity)
3. Return `{ ok: true }` on 200, `{ ok: false, message: "..." }` otherwise

**Error handling:** Network errors, timeouts → `{ ok: false, message: "Could not reach server" }`

**Skills used:** `nextjs-app-router-fundamentals`, `plex` skill

---

### New: `GET /api/integrations/plex/libraries`

Return all Plex library sections from the configured server. Only returns libraries with `type: "movie"` — TV show libraries (`type: "show"`) are filtered out because the folder-name extraction logic only works correctly for flat movie libraries (TV paths include a season subdirectory level that would produce wrong names).

**Logic:**
1. Load settings from DB; if `plexUrl` or `plexToken` missing → 400
2. Fetch `GET {plexUrl}/library/sections` with `X-Plex-Token: {plexToken}`, `Accept: application/json`  
   (per Plex skill: returns `MediaContainer.Directory[]` with `key`, `type`, `title`)
3. Filter to only `type === "movie"` entries
4. Return `[ { key: "1", title: "Movies", type: "movie" }, ... ]`

**Skills used:** `nextjs-app-router-fundamentals`, `plex` skill

---

### New: `POST /api/asset-folders/{id}/create-from-plex`

Create empty poster-stub folders for all titles in the assigned Plex libraries.

**Logic:**
1. Load asset folder by `id`; 404 if missing
2. Parse `plexLibraryKeys` from JSON (the DB column is a raw JSON string); if null, or parsed array is empty → 400 "No Plex libraries assigned"
3. Load settings; if `plexUrl`/`plexToken` missing → 400 "Plex not configured"
4. For each library key (sequentially):
   - Paginate through `GET {plexUrl}/library/sections/{key}/all` using **query parameters** `X-Plex-Container-Start={offset}&X-Plex-Container-Size=200` until accumulated count equals `MediaContainer.totalSize`  
     (per Plex skill & api-docs: `MediaContainer.Metadata[].Media[0].Part[0].file`)
   - For each item: skip if `Media` is absent/empty, or `Media[0].Part` is absent/empty, or `Part[0].file` is null/undefined
   - Extract parent directory basename: `path.basename(path.dirname(file))`
5. Deduplicate all names using a `Set`
6. For each unique name:
   - `fs.mkdir(path.join(folder.path, name), { recursive: true })`
   - Track `created` (dir was new) vs `skipped` (already existed — catch `EEXIST`)
7. Return `{ created: N, skipped: N }`

**Partial failure strategy:** If Plex becomes unreachable mid-pagination, the route returns a 500 with the error message. Folders already created on disk are **not rolled back** — `mkdir` is idempotent (re-running the action will skip them), so partial creation is safe. The client shows the standard error toast.

**Skills used:** `nextjs-app-router-fundamentals`, `plex` skill

---

## Settings Page (Plex Section)

A new **Plex** section in `app/settings/page.tsx`, following the identical UI pattern as the existing TMDB/Fanart `IntegrationSection` component.

**Fields:**
- **Server URL** — text input, placeholder `http://192.168.1.10:32400`
- **Token** — password input (masked)
- **Test Connection** button — calls `POST /api/integrations/plex/test` with current field values (not saved values), shows inline success/error badge (same pattern as TMDB test)
- **Save** button — calls `PATCH /api/settings` with `plexUrl` + `plexToken`

The existing `IntegrationSection` component is designed for a single API key field. Since Plex needs two fields (URL + token), a **new `PlexSection` component** is created in the settings page (not a variation of `IntegrationSection`). It follows the same card/form/mutation patterns.

**Skills used:** `shadcn`, `tanstack-query`

---

## Asset Folder Dialog: Plex Library Assignment

In `components/asset-folder-dialog.tsx`, add a **Plex Libraries** field to both the Add and Edit dialog forms.

**Behaviour:**
- If Plex URL/token are not configured in settings, show a disabled field with hint: "Configure Plex in Settings to assign libraries"
- If configured: fetch `GET /api/integrations/plex/libraries` when the dialog opens (via `useQuery`)
- Render a **multi-select** using shadcn `Command` + `Popover` pattern (badge-list style)  
  Each option shows: library title + type badge (movie / show)
- Selected library keys are stored in form state; when saved, sent to `PATCH /api/asset-folders/{id}` (or `POST /api/asset-folders` for add)

**`plexLibraryKeys` data boundary:**
- The DB column stores a raw JSON string (`text | null`). Drizzle returns it as `string | null`.
- The API routes (`POST /api/asset-folders`, `PATCH /api/asset-folders/{id}`) accept `plexLibraryKeys: string[]` in the request body and persist `JSON.stringify(plexLibraryKeys)` to the column.
- The asset folders list route (`GET /api/asset-folders`) returns raw rows — `plexLibraryKeys` is a `string | null` in the response. Parsing happens in the consumer (dialog and page).
- The form schema uses `plexLibraryKeys: z.array(z.string()).default([])`. When the dialog loads, it parses the raw string: `JSON.parse(folder.plexLibraryKeys ?? "[]")` as the default value.
- Extend `updateAssetFolderSchema` / `createAssetFolderSchema` in `lib/validators.ts` to accept `plexLibraryKeys: z.array(z.string()).optional()`.

**Skills used:** `shadcn`, `tanstack-query`, `drizzle-orm`

---

## Asset Folders Page: Create Button

In `app/asset-folders/page.tsx`, add a **"Create Empty Folders"** button on each folder row.

**Placement:** Between the edit (pencil) button and the delete-empty-folders button in the actions group.

**Icon:** `FolderPlus` from `lucide-react`

**`plexLibraryKeys` in the UI:** `GET /api/asset-folders` returns raw DB rows where `plexLibraryKeys` is `string | null`. The button disabled check is: `!folder.plexLibraryKeys || JSON.parse(folder.plexLibraryKeys).length === 0`.

**Disabled states:**
- If `folder.plexLibraryKeys` is null or parses to an empty array: disabled, tooltip "No Plex libraries assigned"
- If the mutation is in-progress for this folder: shows `Loader2` spinner (same pattern as `cleanMutation`)

**Interaction:**
- Click → opens a confirmation `AlertDialog`  
  "Create empty folders in 'Label'? This will create a subfolder for each title in the assigned Plex libraries that doesn't already have one."
- Confirm → calls `usePersistentMutation` with key `"posterama:pendingCreateFromPlex"` → `POST /api/asset-folders/{id}/create-from-plex`
- Success toast: `"Created N folder(s)"` (or `"No new folders to create"` if `created === 0`)
- Error toast: `"Failed to create folders"`

**Skills used:** `shadcn`, `tanstack-query`

---

## Plex API Usage Summary

All Plex **calls** are made server-side (Next.js route handlers). The Plex token is stored in the DB and sent to the browser via `GET /api/settings` as part of the settings form — this is acceptable for a self-hosted single-user application. No masking is required.

| Endpoint | Purpose | Reference |
|---|---|---|
| `GET /identity` | Test connection | Plex skill `api-endpoints.md` |
| `GET /library/sections` | List libraries | Plex skill + api-docs |
| `GET /library/sections/{key}/all` | List all media in library | Plex skill + api-docs |

**Folder name extraction:** `path.basename(path.dirname(file))` where `file` = `Metadata[i].Media[0].Part[0].file`

**Pagination:** Use `X-Plex-Container-Start` and `X-Plex-Container-Size` as **query parameters** (not headers); stop when accumulated count equals `MediaContainer.totalSize`.

**TV libraries:** Filtered out at `GET /api/integrations/plex/libraries` — only `type: "movie"` sections are returned.

---

## Skills Map

| Task | Skill(s) |
|---|---|
| DB schema + migrations | `drizzle-orm` |
| Route handler implementation | `nextjs-app-router-fundamentals` |
| Plex API calls | `plex` + project `plex-api-docs.json` |
| Settings page Plex section | `shadcn`, `tanstack-query` |
| Asset folder dialog multi-select | `shadcn`, `tanstack-query` |
| Asset folders page action button | `shadcn`, `tanstack-query` |
| UI review | `web-design-guidelines` |
| TypeScript review | `reviewing-typescript-code` |

---

## Out of Scope

- Plex OAuth / PIN-based authentication (plain token entry is sufficient for self-hosted)
- TV show support (seasons/episodes have a different `Media` structure — this feature targets flat movie-style libraries; TV can be added later)
- Syncing folder names back into Plex metadata
- Deleting folders that no longer exist in Plex
