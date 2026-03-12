# Posterama — Infinite Scroll + Server-Side Pagination

## Context

The posters API currently loads all items at once. With 10k+ items this causes:
- ~1.5MB initial JSON payload
- O(n) virtualizer `measure()` on resize (slow at 10k)
- O(n log n) client-side sort on every filter change

Replace with server-side pagination + `useInfiniteQuery`. The virtualizer operates over loaded items only (~200 at a time). Sort/filter/search move to the API. Toolbar search gets a 300ms debounce before firing a new query.

## Stack / Patterns to Follow

- API route pattern: see `app/api/asset-folders/[id]/route.ts` (params, NextResponse)
- `useInfiniteQuery` pattern: TanStack Query v5 — `initialPageParam: 0`, `getNextPageParam` returns `nextOffset` or `undefined`
- Existing toolbar state lives in `hooks/use-poster-filters.ts`
- All layout constants stay in `lib/posters.ts`

---

## Step 1 — API Route (`app/api/asset-folders/[id]/posters/route.ts`)

**New query params** (all optional, with defaults):

| Param | Type | Default | Notes |
|-------|------|---------|-------|
| `offset` | number | 0 | Pagination offset |
| `limit` | number | 200 | Page size (cap at 500) |
| `sort` | `asc\|desc\|newest\|oldest` | `asc` | Matches `SortKey` in hook |
| `filter` | `all\|has-poster\|missing` | `all` | Matches `PosterFilter` in hook |
| `search` | string | `""` | Case-insensitive substring on `title` |

**Response shape:**
```ts
{
  items: PosterItem[]
  total: number       // total matching items (after filter+search, before pagination)
  nextOffset: number | null  // null = no more pages
}
```

**Server logic order:**
1. `readdirSync` + map to `PosterItem[]` with `statSync` (same as current)
2. Apply `filter` (has-poster / missing)
3. Apply `search` (case-insensitive `title.toLowerCase().includes(...)`)
4. Apply `sort` (localeCompare for asc/desc, mtimeMs for newest/oldest)
5. Slice `[offset, offset + limit]`
6. Return `{ items, total: filteredAndSorted.length, nextOffset }`

`nextOffset = offset + limit < total ? offset + limit : null`

---

## Step 2 — `hooks/use-poster-filters.ts`

**Remove:** `displayPosters` (no client-side filtering anymore).

**Keep:** `searchQuery`, `sortKey`, `posterFilter` state + setters.

**Add:** `debouncedSearch` — a debounced (300ms) version of `searchQuery`. This is what goes into the `queryKey` and API param so the query only fires when the user pauses typing.

Use a `useEffect` + `setTimeout`/`clearTimeout` pattern (no extra library needed).

**Export shape stays the same** except `displayPosters` is removed — callers get `{ searchQuery, setSearchQuery, sortKey, setSortKey, posterFilter, setPosterFilter, debouncedSearch }`.

---

## Step 3 — `components/poster-grid.tsx`

**Replace `useQuery` with `useInfiniteQuery`:**

```
queryKey: ["posters", folderId, { sort: sortKey, filter: posterFilter, search: debouncedSearch }]
queryFn: fetch with offset pageParam, limit 200, sort/filter/search params
initialPageParam: 0
getNextPageParam: (lastPage) => lastPage.nextOffset ?? undefined
```

When `sortKey`, `posterFilter`, or `debouncedSearch` change → new query key → TanStack Query automatically resets to page 1 and discards old pages.

**Flatten pages:**
```ts
const allItems = data?.pages.flatMap(p => p.items) ?? []
```

**Infinite scroll trigger** — inside the render, after computing `virtualItems`:
- Get `lastItem = virtualItems.at(-1)`
- `useEffect` watching `lastItem?.index`: if `lastItem.index >= allItems.length - 1` and `hasNextPage` and `!isFetchingNextPage` → call `fetchNextPage()`

**Loading footer:** when `isFetchingNextPage` is true, show a row of skeleton cards below the grid (same Skeleton component, one row of `colCount` items).

**Toolbar props:**
- `total` = `data?.pages[0]?.total ?? 0` (total matching, from first page response)
- `displayed` = `allItems.length` (items loaded so far)
- The result count label should change to e.g. "loaded 200 of 1,432" rather than "X of Y"

**`disabled` prop:** `isLoading || isError || (data?.pages[0]?.total ?? 0) === 0`

---

## Edge Cases

| Case | Behaviour |
|------|-----------|
| Search/sort/filter change | New query key → TanStack resets pages automatically |
| Fast typing in search | `debouncedSearch` absorbs keystrokes; only fires after 300ms pause |
| Scroll to bottom before next page loads | `isFetchingNextPage` guard prevents duplicate `fetchNextPage()` calls |
| Last page | `nextOffset: null` → `getNextPageParam` returns `undefined` → `hasNextPage = false` |
| Empty results | `total: 0`, `items: []` → existing empty state renders |
| API error | `isError` → existing error state renders |

---

## Files to Modify

| File | Change |
|------|--------|
| `app/api/asset-folders/[id]/posters/route.ts` | Add offset/limit/sort/filter/search params; return `{ items, total, nextOffset }` |
| `hooks/use-poster-filters.ts` | Remove `displayPosters`; add `debouncedSearch` |
| `components/poster-grid.tsx` | `useInfiniteQuery`, flatten pages, infinite scroll trigger, loading footer |

`components/poster-toolbar.tsx` — no changes needed.
`lib/posters.ts` — no changes needed.
