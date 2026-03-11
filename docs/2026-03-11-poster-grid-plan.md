# Poster Grid — CSS Grid + Infinite Scroll + Thumbnail Caching

## Context
Asset folders contain movie/TV poster images, each in its own subfolder (`Movie Title (YEAR)/poster.png`). The folder detail page (`/asset-folders/[id]`) currently shows a stub. This feature replaces it with a performant poster grid using CSS auto-fill grid + infinite scroll (Seerr-style approach), our project's shadcn/ui + Tailwind v4 styling, and server-side thumbnail caching via `sharp`.

## Key Decisions
- **Grid layout**: CSS Grid `repeat(auto-fill, minmax(150px, 1fr))` — fully responsive, zero JS column math, no virtualization library
- **Infinite scroll**: `useInfiniteQuery` (TanStack Query) + custom `useScrollBottom` hook (window scroll listener, 200px buffer, 50ms debounce) — no library
- **Page size**: 50 posters per page
- **Thumbnail generation**: `sharp` via `/api/thumbnail` route — resize on first request, cache to `/config/thumbnails/` on disk
- **Browser caching**: `Cache-Control: public, max-age=31536000, immutable`
- **Poster format**: WebP at 300px wide, 2:3 aspect ratio via `paddingBottom: '150%'` CSS trick
- **Folder structure**: Scan 1 level deep for subdirs matching `Movie Title (YEAR)` pattern

---

## Architecture

### Data flow
```
Client → GET /api/asset-folders/[id]/posters?page=1&limit=50
       ← { items: [{ id, title, year, isCollection, posterPath }], total, page, totalPages }

Infinite scroll → fetch next page when scroll reaches 200px from bottom

Each card → GET /api/thumbnail?path=<encoded>&w=300
          → check /config/thumbnails/<hash>.webp
          → if miss: sharp resize → save → serve
          → if hit: serve cached file
          ← WebP, Cache-Control: immutable
```

### Security
Thumbnail API **must** validate `path` starts with `ASSETS_ROOT` (`/assets`). Reject anything outside with 403.

---

## API Routes

> Skills: `nextjs-app-router-fundamentals`, `nextjs-performance`

### `app/api/asset-folders/[id]/posters/route.ts` (new)
- `export const dynamic = "force-dynamic"`
- Query params: `page` (default 1), `limit` (default 50)
- Reads `folder.path` from DB → `readdirSync` → filter subdirs → parse each dirname:
  - Matches `^(.+?)\s*\((\d{4})\)$` → `{ title, year, isCollection: false }`
  - No match → `{ title: dirname, year: null, isCollection: true }`
- Find poster file in each subdir: `poster.png/jpg/jpeg/webp` (case-insensitive) → `posterPath` or `null`
- Paginate sorted results (alphabetical by title), return:
  ```ts
  { items: PosterItem[], total: number, page: number, totalPages: number }
  ```
- Returns `{ items: [], total: 0, page: 1, totalPages: 0 }` if folder not found/unreadable

### `app/api/thumbnail/route.ts` (new)
> Skills: `optimize-images`, `nextjs-performance`

- `export const dynamic = "force-dynamic"`
- Query params: `path` (full path), `w` (width, default 300)
- Validates `path` starts with `ASSETS_ROOT` → 403 otherwise
- Cache key: SHA-256 of `${path}:${w}` → `/config/thumbnails/<hash>.webp`
- Cache hit: stream file with headers
- Cache miss: `sharp(path).resize(w).webp().toFile(cacheFile)` → stream result
- Ensure `/config/thumbnails/` dir exists (`mkdirSync(..., { recursive: true })`)
- Response headers: `Content-Type: image/webp`, `Cache-Control: public, max-age=31536000, immutable`

---

## Frontend

### `hooks/useScrollBottom.ts` (new)
> Skills: `tanstack-query`
- Mirrors Seerr's `useVerticalScroll` hook, adapted for our codebase
- Args: `callback: () => void`, `shouldFetch: boolean`
- Window scroll + resize listeners (passive), 200px buffer, 50ms debounce
- Calls `callback()` when within buffer of page bottom and `shouldFetch` is true

### `components/poster-grid.tsx` (new — client component)
> Skills: `tanstack-query`, `nextjs-app-router-fundamentals`, `frontend-design`, `web-design-guidelines`
- `useInfiniteQuery`:
  - `queryKey: ['posters', folderId]`
  - `queryFn: GET /api/asset-folders/[id]/posters?page=...&limit=50`
  - `getNextPageParam: (last) => last.page < last.totalPages ? last.page + 1 : undefined`
- `useScrollBottom(fetchNextPage, hasNextPage && !isFetchingNextPage)`
- Flattens pages into single items array
- Renders `<ul>` with Tailwind CSS Grid class (see below)
- Loading: appends 10 `<PosterCard.Skeleton />` items at bottom while fetching
- Empty state: centered message "No posters found in this folder" (shadcn muted text styling)

**CSS Grid class** (Tailwind v4):
```
grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-4
```

### `components/poster-card.tsx` (new)
> Skills: `shadcn`, `frontend-design`, `web-design-guidelines`
- Props: `{ title: string, year: number | null, isCollection: boolean, posterPath: string | null }`
- Outer: `rounded-lg overflow-hidden bg-card ring-1 ring-border transition-all duration-200 hover:scale-105 hover:shadow-lg hover:ring-primary cursor-pointer`
- Aspect ratio wrapper: `position: relative; paddingBottom: '150%'` — same CSS trick as Seerr
- If `posterPath` set: `<img src="/api/thumbnail?path=...&w=300" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />`
- If `posterPath` null: absolute-inset div with centered `ImageIcon` (lucide) + muted background (`bg-muted`)
- Below image: title (truncated, 2 lines max) + badge row
  - `year` → shadcn `<Badge variant="secondary">2020</Badge>`
  - `isCollection` → shadcn `<Badge variant="outline">Collection</Badge>`
- `<PosterCard.Skeleton />` static subcomponent: same dimensions, shadcn `Skeleton` for image area + title

### `app/asset-folders/[id]/page.tsx` (replace stub)
> Skills: `nextjs-app-router-fundamentals`, `shadcn`
- Keep server component: fetch folder from DB, 404 if not found
- Render existing page header (icon + label + type badge)
- Below separator: `<PosterGrid folderId={folder.id} />` (client component)

---

## npm Dependencies to Install
```bash
npm install sharp
```
No virtualization library needed.

Note: `sharp` requires native binaries — Node Alpine may need `python3 make g++` in Dockerfile. Add if `npm install` fails in container.

---

## Files to Create/Modify
| Path | Action |
|---|---|
| `app/api/asset-folders/[id]/posters/route.ts` | Create — scan + paginate poster list |
| `app/api/thumbnail/route.ts` | Create — sharp resize + disk cache + serve |
| `hooks/useScrollBottom.ts` | Create — infinite scroll hook |
| `components/poster-grid.tsx` | Create — CSS grid + infinite scroll |
| `components/poster-card.tsx` | Create — card with skeleton subcomponent |
| `app/asset-folders/[id]/page.tsx` | Modify — replace stub with grid |

---

## Verification
1. `npm run build` — zero TypeScript errors
2. `GET /api/asset-folders/[id]/posters?page=1&limit=50` returns paginated list
3. `GET /api/thumbnail?path=/assets/...&w=300` returns WebP; second request served from `/config/thumbnails/`
4. Grid is responsive — columns adjust as viewport changes
5. Scrolling to bottom fetches next page, skeletons appear then resolve
6. Missing-poster cards show placeholder icon, Collection badge shows for unmatched dirnames
