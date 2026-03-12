# Posterama — Virtual Poster Grid Implementation Plan

## Context

The `/app/asset-folders/[id]` page currently shows a placeholder. We need to replace it with a virtualized poster grid that:
- Scans the registered asset folder path for `<Title (YEAR)>/poster.png` files
- Serves server-generated JPEG thumbnails via `sharp` with persistent disk caching
- Renders with `@tanstack/react-virtual` (row-based virtualisation) for performance with large libraries
- Responds dynamically to sidebar expand/collapse and browser window resize via ResizeObserver
- Works on mobile (2-col minimum)

Asset root: `$ASSETS_PATH` (default `/assets`)
DB/cache root: `/config/` (same Docker volume)
Thumbnail cache: `/config/thumbs/`

---

## Skills to Use

| Step | Skills |
|------|--------|
| Install & setup | `nextjs-app-router-fundamentals` |
| Thumbnail API route (sharp) | `optimize-images`, `nextjs-performance` |
| Poster list API route | `nextjs-app-router-fundamentals` |
| PosterGrid client component | `tanstack-query`, `frontend-design` |
| PosterCard component | `shadcn` (Skeleton), `frontend-design` |
| Responsive layout | `frontend-design`, `nextjs-performance` |

---

## Files to Create / Modify

| Action | Path |
|--------|------|
| Create | `lib/posters.ts` — shared types + layout constants |
| Create | `app/api/asset-folders/[id]/posters/route.ts` — poster list API |
| Create | `app/api/asset-folders/[id]/thumb/[title]/route.ts` — thumbnail serving API |
| Create | `components/poster-card.tsx` — single poster card |
| Create | `components/poster-grid.tsx` — virtual grid client component |
| Modify | `app/asset-folders/[id]/page.tsx` — wire in PosterGrid |
| Modify | `package.json` — add `@tanstack/react-virtual` and `sharp` |

---

## Step 0 — Install Packages

```
npm install @tanstack/react-virtual sharp
```

`sharp` must be in `dependencies` (runs at request time). No changes to `next.config.mjs` — thumbnails are served through a custom API route, not `next/image`.

---

## Step 1 — Shared Types & Constants

**`lib/posters.ts`**

```ts
export type PosterItem = {
  title: string      // directory name, e.g. "Dune (2021)"
  thumbUrl: string   // "/api/asset-folders/{id}/thumb/{encodedTitle}"
}

export const THUMB_W = 300
export const THUMB_H = 450       // 2:3 poster ratio
export const THUMB_QUALITY = 80

export const CARD_GAP = 12       // px — matches gap-3
export const GRID_PADDING = 16   // px each side — matches px-4
export const MIN_CARD_WIDTH = 120 // enforces 2-col minimum on narrow screens
```

---

## Step 2 — Poster List API Route

**`app/api/asset-folders/[id]/posters/route.ts`**
Pattern: mirrors `app/api/asset-folders/subdirs/route.ts`

- Look up folder by `id` from DB → 404 if missing
- `readdirSync(folder.path, { withFileTypes: true })`
- Filter to subdirs where `poster.png` exists (`existsSync`)
- Map each subdir to `PosterItem` with `thumbUrl = /api/asset-folders/${id}/thumb/${encodeURIComponent(name)}`
- Sort alphabetically
- Return `NextResponse.json(posters)`

**Security:** `folder.path` comes from DB only — never from the request.

---

## Step 3 — Thumbnail API Route

**`app/api/asset-folders/[id]/thumb/[title]/route.ts`**
`export const dynamic = "force-dynamic"`

### Path validation (in order)
1. DB lookup by `id` → 404 if missing
2. `decodedTitle = decodeURIComponent(params.title)`
3. Reject if `decodedTitle` contains `..`, `/`, or `\` → 400
4. `sourcePath = join(folder.path, decodedTitle, "poster.png")`
5. Verify `sourcePath.startsWith(folder.path + path.sep)` → 403 if not
6. `existsSync(sourcePath)` → 404 if missing

### Cache logic
- `THUMBS_DIR = process.env.THUMBS_PATH ?? "/config/thumbs"`
- Cache filename: `{folderId}_{sha256(decodedTitle).slice(0,16)}.jpg`
  (Node's built-in `crypto.createHash("sha256")` — no extra dep)
- `mkdirSync(THUMBS_DIR, { recursive: true })` before first write
- **Cache hit:** stream file with `Cache-Control: public, max-age=31536000, immutable`
- **Cache miss:**
  ```ts
  await sharp(sourcePath)
    .resize(THUMB_W, THUMB_H, { fit: "cover", position: "top" })
    .jpeg({ quality: THUMB_QUALITY, mozjpeg: true })
    .toFile(cachePath)
  ```
  Then stream the newly written file.

---

## Step 4 — PosterCard Component

**`components/poster-card.tsx`** — `"use client"`

Props: `{ title: string, thumbUrl: string, cardWidth: number }`
`cardHeight = Math.round(cardWidth * 1.5)`

States: `loading | loaded | error` (local `useState`)

- **Loading:** `<Skeleton className="rounded-md" style={{ width, height }} />`
- **Loaded:** `<img src={thumbUrl} alt={title} loading="lazy" />`
- **Error:** grey div with `<ImageOff />` icon from lucide-react

Uses `<Skeleton>` from `@/components/ui/skeleton` (already installed).

---

## Step 5 — PosterGrid Client Component

**`components/poster-grid.tsx`** — `"use client"`

### Data fetching
```ts
useQuery({
  queryKey: ["posters", folderId],
  queryFn: () => fetch(`/api/asset-folders/${folderId}/posters`).then(r => r.json()),
  staleTime: 5 * 60 * 1000,
})
```
Same pattern as `app-sidebar.tsx`.

### Container width measurement
```ts
const containerRef = useRef<HTMLDivElement>(null)
const [containerWidth, setContainerWidth] = useState(0)

useEffect(() => {
  const ro = new ResizeObserver(([entry]) => setContainerWidth(entry.contentRect.width))
  ro.observe(containerRef.current!)
  return () => ro.disconnect()
}, [])
```
`contentRect.width` excludes padding/border; fires on sidebar toggle AND window resize.

### Column & card calculation
```ts
const available = containerWidth - GRID_PADDING * 2
const colCount = Math.max(2, Math.floor((available + CARD_GAP) / (MIN_CARD_WIDTH + CARD_GAP)))
const cardWidth = Math.floor((available - CARD_GAP * (colCount - 1)) / colCount)
const cardHeight = Math.round(cardWidth * 1.5)
```

Typical results:
| Container | Cols | Card width |
|-----------|------|------------|
| 400px | 2 | ~184px |
| 600px | 4 | ~132px |
| 900px | 6 | ~134px |
| 1200px | 8 | ~132px |

### Virtualisation with `lanes` (native grid support)

Use `@tanstack/react-virtual`'s built-in `lanes` option for columns — no manual row-chunking needed. Use `gap` for spacing. Set `useFlushSync: false` for React 19 compatibility.

```ts
import { useVirtualizer } from "@tanstack/react-virtual"

const virtualizer = useVirtualizer({
  count: posters.length,   // total items, NOT rows
  lanes: colCount,         // native column support — items distributed across lanes
  getScrollElement: () => containerRef.current,
  estimateSize: () => cardHeight,  // height only (gap is separate)
  gap: CARD_GAP,           // built-in gap between rows
  paddingStart: GRID_PADDING,
  paddingEnd: GRID_PADDING,
  overscan: 3,
  useFlushSync: false,     // required for React 19 (avoids flushSync warning)
})
```

- `virtualItem.lane` = column index (0 to colCount-1)
- `virtualItem.start` = vertical pixel offset (including gap and paddingStart)
- Horizontal offset = `item.lane * (cardWidth + CARD_GAP) + GRID_PADDING`

### JSX structure

Use `transform: translateY(${item.start}px)` with `top: 0` — the pattern shown in the official docs for correct scroll performance:

```tsx
<div ref={containerRef} className="flex-1 overflow-y-auto">
  <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
    {virtualizer.getVirtualItems().map(item => {
      const poster = posters[item.index]
      const x = item.lane * (cardWidth + CARD_GAP) + GRID_PADDING
      return (
        <div
          key={item.key}
          style={{
            position: "absolute",
            top: 0,
            left: x,
            width: cardWidth,
            height: item.size,
            transform: `translateY(${item.start}px)`,
          }}
        >
          <PosterCard title={poster.title} thumbUrl={poster.thumbUrl} cardWidth={cardWidth} />
        </div>
      )
    })}
  </div>
</div>
```

No CSS `px-4 py-4` on the container — padding handled by virtualizer's `paddingStart`/`paddingEnd` + horizontal offset.

### Non-grid states
- **`isLoading || containerWidth === 0`:** Skeleton grid (`colCount || 4` cols × 2 rows)
- **`isError`:** Centered error message with `text-muted-foreground`
- **`posters.length === 0`:** Empty state with `ImageOff` icon

---

## Step 6 — Modify Folder Detail Page

**`app/asset-folders/[id]/page.tsx`** — stays as server component

Replace the `<main>` block:

```tsx
import { PosterGrid } from "@/components/poster-grid"

// Replace existing <main> placeholder:
<main id="main-content" className="flex flex-1 flex-col overflow-hidden">
  <PosterGrid folderId={id} />
</main>
```

Remove `items-center justify-center` from `<main>` (grid fills its own container).

---

## Data Flow

```
[id]/page.tsx (server)
  → reads folder from DB (for header label/icon)
  → passes folderId to <PosterGrid>

PosterGrid (client)
  → useQuery → GET /api/asset-folders/{id}/posters
       → DB lookup for folder.path
       → readdirSync → filter poster.png dirs → PosterItem[]
  → ResizeObserver → containerWidth → colCount + cardWidth
  → rows = chunk(posters, colCount)
  → useVirtualizer over rows
  → renders PosterCard per item

PosterCard
  → <img src={thumbUrl}> → GET /api/asset-folders/{id}/thumb/{title}
       → DB lookup → path validation
       → check /config/thumbs/{id}_{hash16}.jpg
       → cache miss: sharp → resize 300×450 → JPEG q80 → write cache
       → stream JPEG with immutable Cache-Control
```

---

## Responsive Behaviour

| Scenario | Handled by |
|----------|-----------|
| Sidebar expands/collapses | ResizeObserver on scroll container |
| Browser window resize | Same ResizeObserver |
| Mobile (< 768px) | `Math.max(2, ...)` enforces 2-col minimum |
| Very narrow screens | 2 cols at ~120px each |

No need to use `useIsMobile` hook — ResizeObserver covers both triggers in one code path.

---

## Patterns to Follow (Reference Files)

- **API route shape:** `app/api/asset-folders/subdirs/route.ts` (filesystem scan + NextResponse)
- **Params pattern:** `app/api/asset-folders/[id]/route.ts` (`params: Promise<{ id: string }>`)
- **useQuery pattern:** `components/app-sidebar.tsx`
- **Skeleton usage:** `components/ui/skeleton.tsx`

---

## Verification

1. Add an asset folder pointing to a directory with `<Title>/poster.png` structure
2. Navigate to `/asset-folders/{id}` — poster grid renders with skeletons → posters
3. Toggle sidebar (Ctrl+B / Cmd+B) — column count reflows smoothly
4. Resize browser window — columns reflow
5. On mobile viewport (< 768px) — 2-column layout
6. Check `/config/thumbs/` — JPEG files appear after first load
7. Hard-reload page — thumbnails served from cache (no sharp processing)
8. Check Network tab — thumbnail responses have `Cache-Control: public, max-age=31536000, immutable`
9. Test a folder with no posters — empty state renders correctly
10. Test API error — error state renders correctly
