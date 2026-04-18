# Templates Page & Repositories — Design Spec

## 1. Overview

Two new features built together:

1. **Templates page** — replaces the current placeholder at `/templates`. Displays all discovered templates (local + from repos) as landscape cards with thumbnail, metadata, validity state, source badge, and per-card actions. Client-side filter bar (All / Local / From Repos).
2. **Template Repositories** — a new `/repositories` page under the Templates sidebar group. Users add Git repository URLs; the app clones/pulls them into `/config/templates/repos/` using `simple-git`. A new scheduler task enables periodic auto-sync.

Template cards support two actions via a `MoreHorizontal` dropdown (consistent with poster cards):
- **Local templates**: Delete (removes the directory from `local/`)
- **Repo templates**: Copy to Local (copies the template directory into `local/` with auto-derived name)

---

## 2. Scope

### In scope
- `/config/templates/` directory split into `local/` and `repos/` subdirectories
- `lib/template-loader.ts` updated to scan both subdirs and produce scoped template IDs
- `lib/schema.ts` — new `templateRepos` table + Drizzle migration
- `lib/template-repos.ts` — new server lib: clone/pull via `simple-git`, DB helpers
- `app/api/template-repos/` — REST routes (list, add, delete, sync)
- `app/api/templates/[id]/route.ts` → renamed to `app/api/templates/[...id]/route.ts` (catch-all required for slashed IDs — also impacts engine spec route)
- `app/api/templates/[...id]/thumb/route.ts` — stream `resources/metadata/thumb.png`
- `app/api/templates/[...id]/copy-to-local/route.ts` — `POST` copy repo template into `local/`
- `app/api/templates/[...id]/route.ts` — `DELETE` remove a local template directory
- `app/templates/page.tsx` — landscape card grid with filter bar (All / Local / From Repos) and per-card `…` dropdown
- `app/repositories/page.tsx` — new page: repo list, add dialog, sync buttons
- `components/app-sidebar.tsx` — add Templates + Repositories entries
- `lib/scheduler.ts` + `lib/db.ts` seed — new `repos-sync` task
- `package.json` — add `simple-git`

> **Engine spec impact note:** The storage layout changes (new ID format, `TEMPLATES_LOCAL_DIR`/`TEMPLATES_REPOS_DIR`, regex update) affect `lib/template-loader.ts`, `lib/template-engine.ts`, and all routes defined in the engine spec. Implementers must reconcile both specs.

### Out of scope
- Private repository authentication (SSH keys, tokens)
- Per-folder default template
- Editor UI for per-step `stepOverrides` toggles
- Bulk template application across posters

---

## 3. Storage Layout

```
/config/templates/
  local/                          ← user-managed, never touched by the app
    status-radiant/
      template.yml
      resources/
  repos/                          ← managed by app (clone/pull only)
    my-collection/
      .git/
      dark-theme/
        template.yml
        resources/
      minimal/
        template.yml
    single-template-repo/
      .git/
      template.yml
      resources/
```

Two constants **added** to `lib/constants.ts` (note: `TEMPLATES_DIR` is already defined in the engine spec — only the two new subdirectory constants are new here):
```ts
export const TEMPLATES_LOCAL_DIR = join(TEMPLATES_DIR, "local")
export const TEMPLATES_REPOS_DIR = join(TEMPLATES_DIR, "repos")
```

Template ID format and resolution:

| Source | ID format | `templateDir` resolves to |
|--------|-----------|--------------------------|
| Local single | `local/<id>` | `<TEMPLATES_LOCAL_DIR>/<id>` |
| Repo single-template | `repos/<repoId>` | `<TEMPLATES_REPOS_DIR>/<repoId>` |
| Repo multi-template | `repos/<repoId>/<templateName>` | `<TEMPLATES_REPOS_DIR>/<repoId>/<templateName>` |

Resolution rule in `loadTemplate(id)`: `join(TEMPLATES_DIR, id)` — the subdirectory is implicit in the ID itself. No special-casing needed in the loader beyond the regex update.

Template ID regex updated from `/^[\w-]+$/` to `/^(local\/[\w-]+|repos\/[\w-]+(\/[\w-]+)?)$/`.

> **Engine spec impact:** The existing template engine spec uses the old ID format and `TEMPLATES_DIR` constant. At implementation time, all references to template IDs in the engine spec must use the new scoped format. The `loadTemplate` resolution `join(TEMPLATES_DIR, id)` is unchanged in logic.

---

## 4. `lib/template-loader.ts` changes

`listTemplates()` extended to scan both `TEMPLATES_LOCAL_DIR` and `TEMPLATES_REPOS_DIR`.

**Scan algorithm:**
1. For each root dir (`local/`, `repos/`):
   - Skip if directory doesn't exist
   - List subdirectories (skip `.git`, hidden dirs, files)
   - For each subdir:
     - If `template.yml` exists at the subdir root → single-template entry (ID = `local/<name>` or `repos/<name>`). Root `template.yml` always takes priority — subdirectories are not scanned further even if they also contain templates.
     - Else → scan one level deeper for subdirs containing `template.yml` → multi-template entries (ID = `repos/<name>/<sub>`)
2. For each discovered path, call `loadTemplate(id)` — on success include `{ id, name, description?, stepCount }`, on failure catch and include `{ id, name: id, error: <message> }`
3. Return flat array of all entries

`stepCount` is added to the list response (needed by the Templates page card). This is an **additive change** to the `GET /api/templates` response type defined in the engine spec — implementers must update that type alongside the loader:
```ts
export async function listTemplates(): Promise<{
  id: string
  name: string
  description?: string
  stepCount?: number   // undefined when error
  error?: string
}[]>
```

`loadTemplate(id)` itself is unchanged — still validates ID against regex, resolves path as `join(TEMPLATES_DIR, id)`.

---

## 5. `GET /api/templates/[...id]/thumb`

Streams `<templateDir>/resources/metadata/thumb.png` for a given template ID.

> **Catch-all route:** Template IDs contain slashes (e.g. `repos/my-collection/dark-theme`). This route and `app/api/templates/[...id]/route.ts` (from the engine spec) must both use a Next.js **catch-all segment** (`[...id]`). `params.id` is a `string[]` — join with `'/'` to reconstruct the full ID, then validate against the regex.

- Validates reconstructed ID against the template ID regex
- Resolves `templateDir = join(TEMPLATES_DIR, id)`
- Reads `join(templateDir, "resources/metadata/thumb.png")`
- Returns the file with `Content-Type: image/png` and `Cache-Control: no-store`
- Returns 404 if file not found or ID invalid
- No other image formats supported — only PNG

---

## 6. Database Schema

New table in `lib/schema.ts`:

```ts
export const templateRepos = sqliteTable("template_repos", {
  id: text("id").primaryKey(),                  // nanoid
  url: text("url").notNull().unique(),          // git remote URL (https:// or git://)
  label: text("label").notNull(),               // user-provided display name
  dirName: text("dir_name").notNull().unique(), // sanitized dirname under repos/ — derived once at add time, never changes
  lastSyncedAt: integer("last_synced_at"),      // null = never synced
  lastSyncError: text("last_sync_error"),       // null = last sync succeeded (or never attempted)
  createdAt: integer("created_at").notNull().default(sql`(unixepoch() * 1000)`),
})

export type TemplateRepo = typeof templateRepos.$inferSelect
export type NewTemplateRepo = typeof templateRepos.$inferInsert
```

`dirName` derivation: strip trailing slashes from the URL, take the last path segment (e.g. `https://github.com/user/my-templates.git` → `my-templates`), strip `.git` suffix if present, lowercase, replace non-`[\w-]` chars with `-`. If the resulting string is empty (malformed URL), reject with a 400. If the result collides with an existing `dirName`, append `-2`, `-3`, etc. until unique. `dirName` never changes after creation.

A Drizzle migration is required. No existing tables are modified.

---

## 7. `lib/template-repos.ts`

New server-only lib. Encapsulates all Git and DB operations for template repositories.

```ts
// DB helpers
export function getTemplateRepos(): TemplateRepo[]
export function getTemplateRepoById(id: string): TemplateRepo | undefined
export function insertTemplateRepo(data: NewTemplateRepo): TemplateRepo
export function deleteTemplateRepo(id: string): void

// Git operations (async — shell out via simple-git)
export async function syncTemplateRepo(repo: TemplateRepo): Promise<void>
export async function syncAllTemplateRepos(): Promise<void>  // used by scheduler task
```

`syncTemplateRepo(repo)`:
1. Resolve `repoDir = join(TEMPLATES_REPOS_DIR, repo.dirName)`
2. If `repoDir` does not exist: `git.clone(repo.url, repoDir, ["--depth", "1"])`
3. If `repoDir` exists: `git(repoDir).pull()`
4. On success: update `lastSyncedAt = Date.now()`, clear `lastSyncError`
5. On failure: store error message in `lastSyncError`, re-throw

`syncAllTemplateRepos()`: iterate all repos from DB, call `syncTemplateRepo` for each, catching errors per-repo (one failure does not abort the rest).

`deleteTemplateRepo(id)` (lib function — no HTTP concerns):
1. Load repo from DB — return `undefined` if not found (caller/route handles 404)
2. Delete DB row
3. Remove `join(TEMPLATES_REPOS_DIR, repo.dirName)` from disk using `rmSync({ recursive: true, force: true })`
4. If directory removal fails, log warning but do not throw (DB row already deleted)

**Security:** URL validated to start with `https://` or `git://` — no credentials allowed in URL, no `file://` or shell-special characters. Validation uses a simple allowlist regex: `/^(https?|git):\/\/[^\s'";<>&|`]+$/`.

`simple-git` is used for all Git operations — no `execFile('git', ...)` calls.

---

## 8. API Routes

### `GET /api/template-repos`
Returns all repos from DB.
```ts
{ repos: TemplateRepo[] }
```

### `POST /api/template-repos`
Adds a new repo. Does **not** clone — first sync happens separately.

Request body:
```ts
z.object({
  url: z.string().regex(/^(https?|git):\/\/[^\s'";<>&|`]+$/),
  label: z.string().min(1).max(100),
})
```

Response: `{ repo: TemplateRepo }` (201)

Errors: 400 if validation fails, 409 if `url` already exists.

### `DELETE /api/template-repos/[id]`
Removes repo from DB and deletes its directory from disk.
Response: 204. Returns 404 if not found.

### `POST /api/template-repos/[id]/sync`
Clones (first time) or pulls (subsequent). Synchronous — responds when done.

Response on success: `{ repo: TemplateRepo }` (updated `lastSyncedAt`, cleared `lastSyncError`)
Response on failure: `{ error: string }` (500) — also persists error to `lastSyncError` in DB.

### `DELETE /api/templates/[...id]`
Deletes a local template directory from disk. Only permitted for `local/` templates — returns 400 if the reconstructed ID does not start with `local/` (safety guard against deleting repo templates).

- Reconstructs ID from catch-all segments, validates against regex
- Resolves `templateDir = join(TEMPLATES_LOCAL_DIR, localName)` (where `localName` is the segment after `local/`)
- Additional path-traversal check: `templateDir` must start with `TEMPLATES_LOCAL_DIR + sep`
- Removes directory with `rmSync({ recursive: true, force: true })`
- Response: 204. Returns 404 if not found, 400 if not a local template.

### `POST /api/templates/[...id]/copy-to-local`
Copies a repo template directory (including `resources/`) into `local/`. Only permitted for `repos/` templates — returns 400 if ID does not start with `repos/`.

- Reconstructs and validates ID
- Derives destination name: last segment of the template ID. For `repos/my-collection/dark-theme` → `dark-theme`; for `repos/single-template-repo` (single-template repo with no sub-name) → `single-template-repo`. If the destination already exists, try `<name>-2`, `<name>-3`, etc.
- Copies entire `templateDir` to `join(TEMPLATES_LOCAL_DIR, destName)` using `cpSync({ recursive: true })`
- Response: `{ localId: "local/<destName>" }` (201)
- Returns 404 if source template not found, 400 if not a repo template

---

## 9. Templates Page (`app/templates/page.tsx`)

Client component. Fetches `GET /api/templates` on mount (`useQuery({ queryKey: ["templates"], queryFn: ..., staleTime: 30_000 })`).

### Layout
- Page header: title "Templates", no action buttons
- Filter bar: `ToggleGroup` with three options: **All** · **Local** · **From Repos** — client-side only, filters already-loaded list. Default: All. A template is "Local" if its `id` starts with `local/`, "From Repos" if it starts with `repos/`.
- Body: 2-column CSS grid of template cards (1 col on narrow screens)
- Empty state (after filtering): icon + contextual message
  - All: "No templates found — add a repository or drop folders into `/config/templates/local/`"
  - Local: "No local templates — copy one from a repo to get started"
  - From Repos: "No repository templates — add a repository and sync it"

### Template Card
3:2 landscape aspect ratio. Left 40% / right 60% split. `MoreHorizontal` dropdown button in the top-right corner of the card (absolutely positioned, same pattern as poster cards).

**Left — thumbnail:**
- `<img src="/api/templates/repos/my-collection/dark-theme/thumb" />` — ID segments are natural URL path segments, **not** percent-encoded. For example `repos/my-collection/dark-theme` becomes `/api/templates/repos/my-collection/dark-theme/thumb` (slashes are literal path segments, not `%2F`). The catch-all route splits them back to reconstruct the ID.
- Falls back to a centered `<LayoutTemplate>` icon placeholder if the image 404s (use an `imgError` boolean state, set to `true` in `onError`, then conditionally render placeholder instead of `<img>`)
- Thumbnail fills the left panel, `object-fit: cover`, `object-position: center`

**Right — metadata (top to bottom):**
```
[Name]                              ← font-semibold, 1-line clamp
[Description or blank line]         ← text-muted-foreground, 2-line clamp
[Source badge]                      ← "Local" (primary-colored) | repo dirName e.g. "my-collection" (muted)
[id badge]                          ← monospace, subtle badge, full id e.g. repos/my-collection/dark-theme
Version: 1.1  ·  Author: —         ← small inline pair; em dash when not set
6 steps                             ← text-muted-foreground; omit line entirely if stepCount is undefined
```

If `error` is set (invalid template):
- Description replaced by amber badge "Invalid" + truncated error text
- Whole card at `opacity-60`

**`…` dropdown menu (top-right of card, `align="end"`):**
- Local template: single item — **Delete** (destructive) — triggers `AlertDialog` confirm before calling `DELETE /api/templates/[...id]`
- Repo template: single item — **Copy to Local** — calls `POST /api/templates/[...id]/copy-to-local`; on success invalidates `["templates"]` and shows toast with the new local ID
- Invalid templates: same menu items, not disabled (user may want to delete an invalid local template)

**Mutations:**
- `useMutation` for delete: on success invalidate `["templates"]`, toast "Template deleted"
- `useMutation` for copy-to-local: on success invalidate `["templates"]`, toast "Copied to local as `local/<name>`"

---

## 10. Repositories Page (`app/repositories/page.tsx`)

Client component. Mirrors the Asset Folders page structure.

### Queries & Mutations
- `useQuery({ queryKey: ["template-repos"], queryFn: ... })` → `GET /api/template-repos`
- `useMutation` for add → `POST /api/template-repos`
- `useMutation` for delete → `DELETE /api/template-repos/[id]` (with confirm `AlertDialog`)
- `useMutation` for sync → `POST /api/template-repos/[id]/sync`

On successful sync: invalidate `["template-repos"]` + `["templates"]` queries.
On successful add: invalidate `["template-repos"]`.
On successful delete: invalidate `["template-repos"]` + `["templates"]`.

### Layout
- Page header: title "Repositories", **Add Repository** button (top right)
- Body: vertical list of repo cards (not a grid — repos are fewer and more action-heavy)
- Empty state: icon + "No repositories added" + Add Repository button

### Repo Card
Each card shows:
- **Label** (heading) + URL (muted, truncated)
- **Last synced**: formatted timestamp or "Never synced"
- **Sync error**: if `lastSyncError` is set, shown as an amber inline alert below the metadata
- Actions (top-right): **Sync** button (shows spinner while syncing), **Delete** icon button
- While syncing: Sync button disabled + spinner; card not otherwise blocked

### Add Repository Dialog
Simple `Dialog` with two fields:
- **Label** — text input, required
- **URL** — text input, required, validated client-side against `https://` or `git://` prefix
- Submit: **Add Repository** button
- On success: dialog closes, toast "Repository added", list refreshes

### Delete Confirm
Standard `AlertDialog`: "Delete repository?" — warns that the cloned directory will be removed from disk.

---

## 11. Sidebar Changes (`components/app-sidebar.tsx`)

**Templates group** (replaces the current empty placeholder group):
```
Templates          /templates     icon: LayoutTemplate
Repositories       /repositories  icon: GitBranch
```

**System group** — unchanged: Asset Folders, Tasks, Settings.

Both new entries follow the existing `SidebarMenuButton asChild isActive tooltip` pattern.

---

## 12. Scheduler Task

New task `repos-sync` registered in `lib/scheduler.ts`:

```ts
// TASK_HANDLERS addition:
"repos-sync": (_sig, _onP) => syncAllTemplateRepos(),  // signal unused — simple-git has no abort
```

No mutex group needed — does not touch `mediaItems`, `posterMatches`, or `syncAllFolders`.

Seed row added to `lib/db.ts` following the existing `onConflictDoNothing()` + label-update pattern:
```ts
// In the db.insert(scheduledTasks).values([...]) block:
{ id: "repos-sync", label: "Sync Template Repositories", enabled: 0, cronExpr: "0 4 * * *" },

// In the label-update block (for existing installs):
db.update(scheduledTasks).set({ label: "Sync Template Repositories" }).where(eq(scheduledTasks.id, "repos-sync")).run()
```

Note: field names are `cronExpr` (not `cronExpression`) and `enabled: 0` (integer, not boolean) — matching the `scheduledTasks` schema. Disabled by default; user opts in via Tasks page.

---

## 13. Error Handling

| Scenario | Behaviour |
|----------|-----------|
| `TEMPLATES_LOCAL_DIR` missing | Treated as empty — no entries, no error |
| `TEMPLATES_REPOS_DIR` missing | Treated as empty — no entries, no error |
| Individual template load error | Included in list with `error` field; logged |
| `thumb.png` not found | 404 from thumb route; client shows placeholder icon |
| Clone/pull fails | `lastSyncError` updated in DB; `POST .../sync` returns 500 |
| Delete repo — disk removal fails | Log warning; DB row already deleted; no throw |
| Duplicate repo URL | `POST /api/template-repos` returns 409 |
| Invalid URL format | 400 from API; client-side validation also blocks submission |
| Copy to Local — destination already exists | Auto-append `-2`/`-3` suffix; never errors on collision |
| Copy to Local — source not found | 404 |
| Delete local — ID not `local/` prefix | 400 — safety guard |
| Copy to Local — ID not `repos/` prefix | 400 — safety guard |
| Delete local — directory not found | 404 |
