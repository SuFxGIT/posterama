# Spec: Next.js App Router Convention Fixes

**Date:** 2026-03-18
**Status:** ✅ Implemented

## Overview

Four targeted fixes identified during a Next.js skills review. No new features — correctness and convention compliance only.

---

## Fix 1: `"use client"` on `hooks/use-mobile.ts`

**Problem:** `hooks/use-mobile.ts` uses `useState`, `useEffect`, and `window` (browser-only APIs) but has no `"use client"` directive. It works today only because its sole consumer (`components/ui/sidebar.tsx`) is already a client component, but the module itself is invalid as a server module.

**Fix:** Add `"use client"` as the first line of `hooks/use-mobile.ts`.

**File:** `hooks/use-mobile.ts`

---

## Fix 2a: Title template in `app/layout.tsx`

**Problem:** The root layout exports `metadata.title` as a plain string `"Posterama"`. This means any page-level `generateMetadata` must manually concatenate `" — Posterama"` — duplicating the app name and making it easy to get inconsistent.

**Fix:** Change `metadata.title` to a template object (Next.js Metadata API convention):
```ts
title: { default: "Posterama", template: "%s — Posterama" }
```
Pages that export `generateMetadata` with `{ title: folderLabel }` will automatically render as `"My Movies — Posterama"`. Pages with no `generateMetadata` fall back to `"Posterama"`.

**File:** `app/layout.tsx`

---

## Fix 2b: `generateMetadata` in `app/asset-folders/[id]/page.tsx`

**Problem:** The browser tab always shows "Posterama" regardless of which folder is open. The folder name is available at server render time.

**Fix:** Two changes in `app/asset-folders/[id]/page.tsx`:

1. Wrap `getAssetFolderById` in `React.cache()` at the top of the file. Both `generateMetadata` and `FolderDetailPage` call this function — without caching, Next.js would run the DB query twice per request. `React.cache()` deduplicates calls within a single render pass (per the Next.js metadata skill):
   ```ts
   import { cache } from 'react'
   const getCachedFolder = cache((id: string) => getAssetFolderById(id))
   ```

2. Export `generateMetadata` that awaits `params`, calls `getCachedFolder(id)`, and returns:
   - Found: `{ title: folder.label }` (template in layout appends ` — Posterama`)
   - Not found: `{}` (empty — `notFound()` in the page component handles the 404)

**File:** `app/asset-folders/[id]/page.tsx`

---

## Fix 3: Root `app/not-found.tsx`

**Problem:** `notFound()` is called in `app/asset-folders/[id]/page.tsx` but no custom `not-found.tsx` exists. Next.js falls back to a bare default 404 page that breaks out of the app shell entirely.

**Fix:** Create `app/not-found.tsx` as a Server Component following the established page pattern (header bar + `Empty` component family). Renders inside the root layout, so it inherits the sidebar shell.

**Structure:**
```
<div class="flex flex-1 flex-col">
  <header>  ← SidebarTrigger + Separator + "Not Found" title
  <main>    ← Empty > EmptyHeader > EmptyMedia (FileQuestion icon) + EmptyTitle "Page Not Found" + EmptyDescription + EmptyContent (<Button asChild><Link href="/dashboard">Go Home</Link></Button>)
```

**File:** `app/not-found.tsx` (new)

---

## Fix 4a: Root `app/error.tsx`

**Problem:** No error boundary exists anywhere in the app. Unhandled errors during server component rendering produce a generic Next.js crash page outside the app shell.

**Fix:** Create `app/error.tsx` as a Client Component (`"use client"` required by Next.js — receives `reset` callback). Renders inside the root layout shell.

**Props:** `{ error: Error & { digest?: string }, reset: () => void }`

**Structure:**
```
<div class="flex flex-1 flex-col">
  <header>  ← SidebarTrigger + Separator + "Error" title
  <main>    ← Empty > EmptyHeader > EmptyMedia (AlertCircle icon) + EmptyTitle "Something went wrong" + EmptyDescription (error.message or generic fallback) + EmptyContent (Button onClick={reset} "Try again")
```

**Note:** `error.message` may be generic in production ("An error occurred in the Server Components render"). Show it as-is — it is still useful for development and for errors that do propagate a message.

**File:** `app/error.tsx` (new)

---

## Fix 4b: Scoped `app/asset-folders/[id]/error.tsx`

**Problem:** The folder detail route is the most error-prone server component (reads from disk + DB). A scoped error boundary provides a better recovery UX than the root fallback.

**Fix:** Create `app/asset-folders/[id]/error.tsx` as a Client Component. Same structure as root `error.tsx` but with an additional "Back to Folders" recovery action.

**Props:** Same as root error boundary.

**Structure:**
```
<div class="flex flex-1 flex-col">
  <header>  ← SidebarTrigger + Separator + "Error" title
  <main>    ← Empty > EmptyHeader > EmptyMedia (AlertCircle icon) + EmptyTitle "Failed to load folder" + EmptyDescription + EmptyContent (two buttons: Button onClick={reset} "Try again" + <Button asChild variant="outline"><Link href="/asset-folders">Back to Folders</Link></Button>)
```

**File:** `app/asset-folders/[id]/error.tsx` (new)

---

## Fix 5: `app/asset-folders/[id]/loading.tsx`

**Problem:** No loading UI exists for the folder detail route during server-side navigation. Users see a blank flash before the page resolves.

**Fix:** Create `app/asset-folders/[id]/loading.tsx` as a Server Component (no `"use client"` needed). Shows a skeleton that mirrors the folder detail page layout.

**Structure:**
```
<div class="flex h-full flex-col">
  <header class="flex h-14 shrink-0 items-center gap-2 border-b px-4">
    ← Skeleton for icon + title + badge (matches real header dimensions)
  <main class="flex-1 min-h-0 overflow-hidden p-4">
    ← Grid of Skeleton cards (responsive, 18 cards) matching poster card proportions — 18 fills a typical viewport at the default 4–6 column grid without requiring scroll
```

**File:** `app/asset-folders/[id]/loading.tsx` (new)

---

## Files Changed

| File | Action |
|------|--------|
| `hooks/use-mobile.ts` | Edit — add `"use client"` |
| `app/layout.tsx` | Edit — change `metadata.title` to template object |
| `app/asset-folders/[id]/page.tsx` | Edit — add `React.cache()` wrapper + `generateMetadata` export |
| `app/not-found.tsx` | Create |
| `app/error.tsx` | Create |
| `app/asset-folders/[id]/error.tsx` | Create |
| `app/asset-folders/[id]/loading.tsx` | Create |

---

## Constraints

- All new UI files must use the `Empty` / `EmptyHeader` / `EmptyMedia` / `EmptyTitle` / `EmptyDescription` / `EmptyContent` component family (`components/ui/empty.tsx`) consistent with `dashboard/page.tsx` and `templates/page.tsx`
- Icons from `lucide-react` only
- No new dependencies
- `error.tsx` files must be `"use client"`, `not-found.tsx` and `loading.tsx` must be Server Components (no directive)
- `generateMetadata` must type `params` as `Promise<{ id: string }>` and `await` it, per Next.js 15+ async params pattern
