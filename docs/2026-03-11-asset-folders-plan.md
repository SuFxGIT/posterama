# Asset Folders — Full CRUD Implementation

## Context
Posterama needs to let users manage "asset folders" — server directories containing poster images. Each folder has a user-facing label, a type (movie or tv), and a path. The host filesystem is mounted at `/assets` inside the Docker container. Users pick a subdirectory of `/assets` via a dropdown (1-level deep scan). This is the first real backend feature and establishes the DB + API pattern for the rest of the app.

## Key Decisions
- **Storage**: SQLite + Drizzle ORM (agreed stack)
- **Path selection**: API reads `/assets` subdirs at runtime; dropdown in the form
- **UX**: `/asset-folders` page with list; Dialog for add/edit form
- **CRUD scope**: Full — create, edit (label + type only; path not editable), delete with confirmation

---

## Database

### `lib/schema.ts` (new)
```ts
assetFolders table:
  id          text     PRIMARY KEY  (nanoid, 21 chars)
  label       text     NOT NULL
  type        text     NOT NULL     CHECK(type IN ('movie','tv'))
  path        text     NOT NULL     UNIQUE
  createdAt   integer  NOT NULL     (Date.now())
  updatedAt   integer  NOT NULL     (Date.now())
```

### `lib/db.ts` (new)
- `better-sqlite3` connection to `/data/posterama.db`
- Drizzle instance exported as `db`
- `/data` is a Docker volume (persisted across restarts)

### `drizzle.config.ts` (new)
- Migrations output: `drizzle/migrations/`
- Dialect: sqlite, dbCredentials path: `/data/posterama.db`

### Docker
- Add named volume `posterama_data` mounted at `/data` in `docker-compose.dev.yml`

---

## API Routes

| File | Methods | Purpose |
|---|---|---|
| `app/api/asset-folders/route.ts` | GET, POST | List all / Create new |
| `app/api/asset-folders/[id]/route.ts` | PATCH, DELETE | Update label+type / Delete |
| `app/api/asset-folders/subdirs/route.ts` | GET | Read `/assets`, return 1-level subdirs |

### `lib/validators.ts` (new — Zod schemas)
```ts
createAssetFolderSchema = { label: string.min(1), type: enum(['movie','tv']), path: string.min(1) }
updateAssetFolderSchema = { label: string.min(1).optional(), type: enum(['movie','tv']).optional() }
```

---

## Frontend

### `app/asset-folders/page.tsx` (replace stub)
- `"use client"`
- `useQuery({ queryKey: ['asset-folders'], queryFn: GET /api/asset-folders })`
- Card/table list: label, type badge (Movie/TV), path, Edit + Delete actions
- "Add Folder" button → `<AssetFolderDialog mode="add" />`
- Edit button → `<AssetFolderDialog mode="edit" folder={row} />`
- Delete button → `<AlertDialog>` confirmation → DELETE mutation → invalidate query

### `components/asset-folder-dialog.tsx` (new)
- shadcn `Dialog` + React Hook Form + Zod resolver
- Fields:
  - **Label** — `Input`
  - **Type** — `ToggleGroup` (Movie | TV) — 2 choices, per shadcn rules
  - **Path** — `Select` dropdown; options from `useQuery(['asset-subdirs'], GET /api/asset-folders/subdirs)`; displays subdir name, value is full `/assets/<name>` path; hidden in edit mode
- On success: close dialog, invalidate `['asset-folders']`

### `components/app-sidebar.tsx` (modify)
- Add `useQuery({ queryKey: ['asset-folders'] })` to fetch live folder list
- Render each folder as `SidebarMenuItem` in the Asset Folders section
- Icon: `Film` for movie, `Tv` for tv
- Link to `/asset-folders/[id]` (stub page, shows folder name)
- Empty section shows no items (sidebar collapses gracefully when section is empty)

### `app/asset-folders/[id]/page.tsx` (new stub)
- Shows folder label + type as a placeholder for future poster grid

---

## Skills to Install First
```bash
npx skills add jezweb/claude-skills@react-hook-form-zod -y   # React Hook Form + Zod (1.2K installs)
```
Already installed: `drizzle-orm`, `tanstack-query`, `shadcn`, `nextjs-app-router-fundamentals`

## Install npm Dependencies
```bash
npm install better-sqlite3 drizzle-orm nanoid @tanstack/react-query react-hook-form @hookform/resolvers zod
npm install -D drizzle-kit @types/better-sqlite3
npx drizzle-kit generate
npx drizzle-kit migrate
```

Note: TanStack Query provider (`QueryClientProvider`) needs to be added to `app/layout.tsx` via a `components/providers.tsx` client wrapper.

---

## Files to Create/Modify
| Path | Action |
|---|---|
| `lib/schema.ts` | Create |
| `lib/db.ts` | Create |
| `lib/validators.ts` | Create |
| `drizzle.config.ts` | Create |
| `drizzle/migrations/` | Auto-generated |
| `app/api/asset-folders/route.ts` | Create |
| `app/api/asset-folders/[id]/route.ts` | Create |
| `app/api/asset-folders/subdirs/route.ts` | Create |
| `app/asset-folders/page.tsx` | Replace stub |
| `app/asset-folders/[id]/page.tsx` | Create stub |
| `components/asset-folder-dialog.tsx` | Create |
| `components/providers.tsx` | Create (QueryClientProvider wrapper) |
| `components/app-sidebar.tsx` | Modify — dynamic folder list |
| `app/layout.tsx` | Modify — wrap with Providers |
| `docker-compose.dev.yml` | Modify — add /data volume |

---

## Verification
1. `npm run build` — zero TypeScript errors
2. `GET /api/asset-folders/subdirs` returns array of subdir paths under `/assets`
3. Add a folder via the dialog — appears in list and sidebar
4. Edit label/type — changes reflected in list and sidebar immediately
5. Delete with confirmation — removed from list and sidebar
6. Refresh — data persists (SQLite on `/data` volume)
