# Next.js Convention Fixes Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status: ✅ Implemented**

**Goal:** Fix six Next.js App Router convention violations identified during a skills review: missing `"use client"` directive, missing metadata title template, missing `generateMetadata` with deduped DB call, missing `not-found.tsx`, missing root and scoped `error.tsx`, and missing `loading.tsx`.

**Architecture:** All changes are isolated to existing files or new special files (`error.tsx`, `not-found.tsx`, `loading.tsx`) that Next.js auto-wires. No new abstractions or dependencies required.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, React 19, shadcn/ui (`Empty` family), lucide-react, Tailwind v4, `React.cache()`

---

### Task 1: Add `"use client"` to `hooks/use-mobile.ts`

**Skills:** `next-best-practices`

**Files:**
- Modify: `hooks/use-mobile.ts`

- [ ] **Step 1: Load skills**

  Read the following skill in full before proceeding:
  - `.agents/skills/next-best-practices/SKILL.md`
  - `.agents/skills/next-best-practices/directives.md`

- [ ] **Step 2: Add the directive**

  Add `"use client"` as the very first line of `hooks/use-mobile.ts`. The file must begin:

  ```ts
  "use client"

  import * as React from "react"
  ```

- [ ] **Step 3: Verify typecheck passes**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 4: Commit**

  ```bash
  git add hooks/use-mobile.ts
  git commit -m "fix: add 'use client' directive to use-mobile hook"
  ```

---

### Task 2: Title template in `app/layout.tsx` + `generateMetadata` in folder detail page

**Skills:** `next-best-practices`, `nextjs-app-router-patterns`

**Files:**
- Modify: `app/layout.tsx`
- Modify: `app/asset-folders/[id]/page.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `.agents/skills/next-best-practices/SKILL.md`
  - `.agents/skills/next-best-practices/metadata.md`
  - `.agents/skills/next-best-practices/async-patterns.md`
  - `.agents/skills/nextjs-app-router-patterns/SKILL.md`

- [ ] **Step 2: Update `metadata.title` in `app/layout.tsx`**

  Change the `metadata` export from a plain string to a title template object:

  ```ts
  export const metadata: Metadata = {
    title: { default: "Posterama", template: "%s — Posterama" },
    description: "Poster browser and generator for Plex server owners",
  }
  ```

  This makes every page that exports `{ title: "Some Name" }` automatically render as `"Some Name — Posterama"` in the browser tab. Pages with no `generateMetadata` fall back to `"Posterama"`.

- [ ] **Step 3: Add `React.cache()` wrapper and `generateMetadata` to `app/asset-folders/[id]/page.tsx`**

  The file currently imports `getAssetFolderById` from `@/lib/db` and calls it inside `FolderDetailPage`. Both `generateMetadata` and `FolderDetailPage` need the same data — wrap the call in `React.cache()` so both share one DB lookup per request.

  Final file content:

  ```tsx
  import { cache } from "react"
  import type { Metadata } from "next"
  import { Film, Tv } from "lucide-react"
  import { notFound } from "next/navigation"
  import { SidebarTrigger } from "@/components/ui/sidebar"
  import { Separator } from "@/components/ui/separator"
  import { Badge } from "@/components/ui/badge"
  import { getAssetFolderById } from "@/lib/db"
  import { PosterGrid } from "@/components/poster-grid"

  const getCachedFolder = cache((id: string) => getAssetFolderById(id))

  export async function generateMetadata({
    params,
  }: {
    params: Promise<{ id: string }>
  }): Promise<Metadata> {
    const { id } = await params
    const folder = getCachedFolder(id)
    if (!folder) return {}
    return { title: folder.label }
  }

  export default async function FolderDetailPage({
    params,
  }: {
    params: Promise<{ id: string }>
  }) {
    const { id } = await params
    const folder = getCachedFolder(id)

    if (!folder) notFound()

    const Icon = folder.type === "movie" ? Film : Tv

    return (
      <div className="flex h-full flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
          <Separator orientation="vertical" className="h-4" />
          <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
          <h1 className="text-sm font-medium">{folder.label}</h1>
          <Badge variant="secondary" className="ml-1">
            {folder.type === "movie" ? "Movie" : "TV Show"}
          </Badge>
        </header>

        <main id="main-content" className="flex-1 min-h-0 overflow-hidden">
          <PosterGrid folderId={id} folderType={folder.type} />
        </main>
      </div>
    )
  }
  ```

- [ ] **Step 4: Verify typecheck passes**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 5: Commit**

  ```bash
  git add app/layout.tsx app/asset-folders/\[id\]/page.tsx
  git commit -m "feat: add metadata title template and generateMetadata for folder detail"
  ```

---

### Task 3: Create `app/not-found.tsx`

**Skills:** `next-best-practices`, `shadcn`

**Files:**
- Create: `app/not-found.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `.agents/skills/next-best-practices/SKILL.md`
  - `.agents/skills/next-best-practices/error-handling.md`
  - `.agents/skills/shadcn/SKILL.md`

- [ ] **Step 2: Create `app/not-found.tsx`**

  Server Component (no `"use client"`). Follows the same page shell as `app/dashboard/page.tsx` — header bar with `SidebarTrigger` + `Separator` + title, then `<main>` with the `Empty` family. Uses a `Link` wrapped in `Button asChild` for navigation.

  ```tsx
  import Link from "next/link"
  import { FileQuestion } from "lucide-react"
  import { SidebarTrigger } from "@/components/ui/sidebar"
  import { Separator } from "@/components/ui/separator"
  import { Button } from "@/components/ui/button"
  import {
    Empty,
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
  } from "@/components/ui/empty"

  export default function NotFound() {
    return (
      <div className="flex flex-1 flex-col">
        <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
          <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
          <Separator orientation="vertical" className="h-4" />
          <h1 className="text-sm font-medium">Not Found</h1>
        </header>

        <main id="main-content" className="flex flex-1 flex-col">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FileQuestion aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>Page Not Found</EmptyTitle>
              <EmptyDescription>
                The page you&apos;re looking for doesn&apos;t exist.
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button asChild>
                <Link href="/dashboard">Go Home</Link>
              </Button>
            </EmptyContent>
          </Empty>
        </main>
      </div>
    )
  }
  ```

- [ ] **Step 3: Verify typecheck passes**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 4: Commit**

  ```bash
  git add app/not-found.tsx
  git commit -m "feat: add custom not-found page"
  ```

---

### Task 4: Create root `app/error.tsx`

**Skills:** `next-best-practices`, `shadcn`

**Files:**
- Create: `app/error.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `.agents/skills/next-best-practices/SKILL.md`
  - `.agents/skills/next-best-practices/error-handling.md`
  - `.agents/skills/shadcn/SKILL.md`

- [ ] **Step 2: Create `app/error.tsx`**

  Must be `"use client"` — Next.js requires this for `error.tsx` because it receives the `reset` callback. Follows the same page shell pattern. Does not include `<html>/<body>` tags (those are only for `global-error.tsx`).

  ```tsx
  "use client"

  import { AlertCircle } from "lucide-react"
  import { SidebarTrigger } from "@/components/ui/sidebar"
  import { Separator } from "@/components/ui/separator"
  import { Button } from "@/components/ui/button"
  import {
    Empty,
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
  } from "@/components/ui/empty"

  export default function ErrorPage({
    error,
    reset,
  }: {
    error: Error & { digest?: string }
    reset: () => void
  }) {
    return (
      <div className="flex flex-1 flex-col">
        <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
          <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
          <Separator orientation="vertical" className="h-4" />
          <h1 className="text-sm font-medium">Error</h1>
        </header>

        <main id="main-content" className="flex flex-1 flex-col">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <AlertCircle aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>Something went wrong</EmptyTitle>
              <EmptyDescription>
                {error.message || "An unexpected error occurred."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={reset}>Try again</Button>
            </EmptyContent>
          </Empty>
        </main>
      </div>
    )
  }
  ```

- [ ] **Step 3: Verify typecheck passes**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 4: Commit**

  ```bash
  git add app/error.tsx
  git commit -m "feat: add root error boundary"
  ```

---

### Task 5: Create scoped `app/asset-folders/[id]/error.tsx`

**Skills:** `next-best-practices`, `shadcn`

**Files:**
- Create: `app/asset-folders/[id]/error.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `.agents/skills/next-best-practices/SKILL.md`
  - `.agents/skills/next-best-practices/error-handling.md`
  - `.agents/skills/shadcn/SKILL.md`

- [ ] **Step 2: Create `app/asset-folders/[id]/error.tsx`**

  Same as root `error.tsx` but scoped to the folder detail route. Adds a second recovery action — "Back to Folders" — using `Button asChild` wrapping a `Link`. This is the most error-prone server route (reads DB + disk on every navigation).

  ```tsx
  "use client"

  import Link from "next/link"
  import { AlertCircle } from "lucide-react"
  import { SidebarTrigger } from "@/components/ui/sidebar"
  import { Separator } from "@/components/ui/separator"
  import { Button } from "@/components/ui/button"
  import {
    Empty,
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
  } from "@/components/ui/empty"

  export default function FolderErrorPage({
    error,
    reset,
  }: {
    error: Error & { digest?: string }
    reset: () => void
  }) {
    return (
      <div className="flex flex-1 flex-col">
        <header className="flex h-14 items-center gap-2 px-4 border-b shrink-0">
          <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
          <Separator orientation="vertical" className="h-4" />
          <h1 className="text-sm font-medium">Error</h1>
        </header>

        <main id="main-content" className="flex flex-1 flex-col">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <AlertCircle aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>Failed to load folder</EmptyTitle>
              <EmptyDescription>
                {error.message || "An unexpected error occurred loading this folder."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent className="flex gap-2">
              <Button onClick={reset}>Try again</Button>
              <Button asChild variant="outline">
                <Link href="/asset-folders">Back to Folders</Link>
              </Button>
            </EmptyContent>
          </Empty>
        </main>
      </div>
    )
  }
  ```

- [ ] **Step 3: Verify typecheck passes**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 4: Commit**

  ```bash
  git add "app/asset-folders/[id]/error.tsx"
  git commit -m "feat: add scoped error boundary for folder detail route"
  ```

---

### Task 6: Create `app/asset-folders/[id]/loading.tsx`

**Skills:** `next-best-practices`, `shadcn`

**Files:**
- Create: `app/asset-folders/[id]/loading.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `.agents/skills/next-best-practices/SKILL.md`
  - `.agents/skills/shadcn/SKILL.md`

- [ ] **Step 2: Create `app/asset-folders/[id]/loading.tsx`**

  Server Component (no `"use client"`). Mirrors the folder detail page layout (`app/asset-folders/[id]/page.tsx`) using `Skeleton` components. Header matches the `h-14` bar dimensions; main shows a responsive grid of poster-sized skeleton cards.

  ```tsx
  import { Skeleton } from "@/components/ui/skeleton"
  import { SidebarTrigger } from "@/components/ui/sidebar"
  import { Separator } from "@/components/ui/separator"

  export default function FolderDetailLoading() {
    return (
      <div className="flex h-full flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <SidebarTrigger aria-label="Toggle sidebar" className="-ml-1" />
          <Separator orientation="vertical" className="h-4" />
          <Skeleton className="h-4 w-4 rounded-none" />
          <Skeleton className="h-4 w-32" />
          <Skeleton className="ml-1 h-5 w-16 rounded-full" />
        </header>

        <main id="main-content" className="flex-1 min-h-0 overflow-auto p-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {Array.from({ length: 18 }).map((_, i) => (
              <div key={i} className="flex flex-col gap-1.5">
                <Skeleton className="w-full" style={{ aspectRatio: "2/3" }} />
                <Skeleton className="h-3 w-3/4" />
              </div>
            ))}
          </div>
        </main>
      </div>
    )
  }
  ```

- [ ] **Step 3: Verify typecheck passes**

  ```bash
  npm run typecheck
  ```

  Expected: no errors.

- [ ] **Step 4: Commit**

  ```bash
  git add "app/asset-folders/[id]/loading.tsx"
  git commit -m "feat: add loading skeleton for folder detail route"
  ```

---

### Task 7: Final verification

**Skills:** `verification-before-completion`

**Files:** (read-only)

- [ ] **Step 1: Load skill**

  Read `.agents/skills/verification-before-completion/SKILL.md` in full.

- [ ] **Step 2: Run typecheck**

  ```bash
  npm run typecheck
  ```

  Expected: exit 0, no errors.

- [ ] **Step 3: Run lint**

  ```bash
  npm run lint
  ```

  Expected: exit 0, no errors.

- [ ] **Step 4: Verify all files exist**

  ```bash
  ls hooks/use-mobile.ts \
     app/layout.tsx \
     "app/asset-folders/[id]/page.tsx" \
     app/not-found.tsx \
     app/error.tsx \
     "app/asset-folders/[id]/error.tsx" \
     "app/asset-folders/[id]/loading.tsx"
  ```

  Expected: all 7 paths print without "No such file" errors.

- [ ] **Step 5: Verify git log**

  ```bash
  git log --oneline -6
  ```

  Expected: 6 commits visible — one per task.
