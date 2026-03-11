# Poster Grid — Virtualized + Thumbnail Caching

## Context
Asset folders contain movie/TV poster images, each in its own subfolder (`Movie Title (YEAR)/poster.png`). The folder detail page (`/asset-folders/[id]`) currently shows a stub. This feature replaces that stub with a high-performance virtualized poster grid for folders containing thousands of images. Clicking a card will later open a poster editor modal (not implemented yet — cards are non-interactive for now).

## Key Decisions
- **Virtualization**: `@tanstack/react-virtual` (same TanStack ecosystem, row-based virtualizer with JS-calculated columns)
- **Thumbnail generation**: `sharp` via a custom API route — resizes on first request, caches to `/config/thumbnails/` on disk (persists across container restarts)
- **Browser caching**: `Cache-Control: public, max-age=31536000, immutable` on thumbnail responses
- **Poster format**: WebP thumbnails at 300px wide, 2:3 aspect ratio (450px tall)
- **Folder structure**: Scan 1 level deep for subdirs matching `Movie Title (YEAR)` — look for `poster.png/jpg/jpeg/webp`

---

## Architecture

### Data flow
```
Client → GET /api/asset-folders/[id]/posters
       ← [{ id, title, year, isCollection, posterPath }]

Each card → GET /api/thumbnail?path=<encoded>&w=300
          → check /config/thumbnails/<hash>.webp
          → if miss: sharp resize → save → serve
          → if hit: serve cached file
          ← WebP thumbnail, Cache-Control: immutable
```

### Security
Thumbnail API **must** validate that `path` starts with `ASSETS_ROOT` (`/assets`) to prevent path traversal. Reject any path outside this prefix with 403.

---

## API Routes

### `app/api/asset-folders/[id]/posters/route.ts` (new)
- `export const dynamic = "force-dynamic"`
- `GET`: reads `folder.path` from DB, calls `readdirSync` on it, filters subdirs, parses `Movie Title (YEAR)` with regex `^(.+?)\s*\((\d{4})\)$`, finds poster file (`poster.png/jpg/jpeg/webp`, case-insensitive)
- Returns: `{ id: string (nanoid), title: string, year: number | null, isCollection: boolean, posterPath: string | null }[]`
- Parse logic: if dirname matches `^(.+?)\s*\((\d{4})\)$` → `{ title, year, isCollection: false }`; otherwise → `{ title: dirname, year: null, isCollection: true }`
- **`posterPath` is `null` when no poster file found in the subfolder** — card is still returned so the folder appears in the grid
- Empty array only if folder not found in DB or path unreadable

### `app/api/thumbnail/route.ts` (new)
- `export const dynamic = "force-dynamic"`
- Query params: `path` (full path to source image), `w` (width, default 300)
- Validates: `path` must start with `ASSETS_ROOT`
- Cache key: SHA-256 of `${path}:${w}` → `/config/thumbnails/<hash>.webp`
- If cache hit: stream file with headers
- If miss: `sharp(path).resize(w).webp().toFile(cacheFile)` → stream result
- Response headers: `Content-Type: image/webp`, `Cache-Control: public, max-age=31536000, immutable`

---

## Frontend

### `components/poster-grid.tsx` (new — client component)
- `useQuery({ queryKey: ['posters', folderId], queryFn: GET /api/asset-folders/[id]/posters })`
- Container ref + `ResizeObserver` to get current width
- `columnCount = Math.max(1, Math.floor(containerWidth / (CARD_WIDTH + GAP)))`
- `rowCount = Math.ceil(items.length / columnCount)`
- `useVirtualizer({ count: rowCount, getScrollElement, estimateSize: () => CARD_HEIGHT + GAP, overscan: 3 })`
- Renders virtualizer rows; each row renders N poster cards side by side
- `CARD_WIDTH = 200`, `CARD_HEIGHT = 300` (2:3 poster ratio), `GAP = 16`
- Loading state: skeleton cards in same grid layout
- Empty state: "No posters found in this folder"

### `components/poster-card.tsx` (new)
- Props: `{ title: string, year: number | null, isCollection: boolean, posterPath: string | null }`
- If `posterPath` is set: `<img src="/api/thumbnail?path=...&w=300" loading="lazy" />`
- If `posterPath` is `null`: placeholder card — film/image icon centered in the 2:3 poster area, same card dimensions as normal cards
- Title below image area
- Badge: year (e.g. `2020`) if `year` is set; `Collection` badge if `isCollection` is true
- Hover: subtle scale + shadow
- Click: `onClick` prop (no-op stub for now, editor modal wired later)

### `app/asset-folders/[id]/page.tsx` (replace stub)
- Keep as server component: fetches folder from DB, passes `folder.id` and `folder.path` as props
- Renders page header (icon + label + type badge — same as current stub)
- Below header: `<PosterGrid folderId={folder.id} />` (client component)

---

## npm Dependencies to Install
```bash
npm install @tanstack/react-virtual sharp
```
Note: `sharp` requires native binaries. Dockerfile.dev must have appropriate build tools (Node Alpine includes them via `node-gyp`). May need `apk add --no-cache python3 make g++` if build fails.

---

## Files to Create/Modify
| Path | Action |
|---|---|
| `app/api/asset-folders/[id]/posters/route.ts` | Create — scan folder, return poster list |
| `app/api/thumbnail/route.ts` | Create — sharp resize + disk cache + serve |
| `components/poster-grid.tsx` | Create — virtualized grid with react-virtual |
| `components/poster-card.tsx` | Create — individual poster card |
| `app/asset-folders/[id]/page.tsx` | Modify — replace stub with grid |

---

## Verification
1. `npm run build` — zero TypeScript errors
2. `GET /api/asset-folders/[id]/posters` returns poster list for a real folder
3. `GET /api/thumbnail?path=/assets/Movie%20Title%20(2020)/poster.jpg&w=300` returns WebP thumbnail
4. Second request to thumbnail hits disk cache (check `/config/thumbnails/` has files)
5. Poster grid renders with correct columns, smooth scroll through 1000+ items
6. Sidebar folder link navigates to the grid page
