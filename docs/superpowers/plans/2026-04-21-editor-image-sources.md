# Editor Image Sources Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add collection images, TV season images, a season image filter toggle, and a season selector + season poster save to the poster editor dialog.

**Architecture:** A new shared `lib/tmdb-images.ts` provides the `TmdbImage` type, `mapImage`, and `sortByVoteDesc` used by all image routes and the dialog. Two new API routes (`/api/tmdb/collection-images` and `/api/tmdb/tv-images`) handle each source type. The dialog is extended with a season selector dropdown and a season filter toggle, both gated on `hasSeasonsForEditor`. The save route is extended to write `Season{N}.png` and perform a targeted `seasonPosterStates` upsert.

**Tech Stack:** Next.js App Router route handlers, TypeScript strict, Drizzle ORM + better-sqlite3, @tanstack/react-query v5, shadcn/ui (radix-lyra), Vitest

**Spec:** `docs/superpowers/specs/2026-04-21-editor-image-sources-design.md`

---

## File Map

| File | Action | Purpose |
|---|---|---|
| `lib/tmdb-images.ts` | **Create** | Shared `TmdbImage`, `TmdbImagesResponse`, `mapImage`, `sortByVoteDesc` |
| `lib/__tests__/tmdb-images.test.ts` | **Create** | Unit tests for `mapImage` and `sortByVoteDesc` |
| `app/api/tmdb/images/route.ts` | **Modify** | Import from shared lib; add sort; reject `collection` |
| `app/api/tmdb/collection-images/route.ts` | **Create** | Collection + member images |
| `app/api/tmdb/tv-images/route.ts` | **Create** | Show-level + season poster images |
| `app/api/asset-folders/[id]/posters/[title]/info/route.ts` | **Modify** | Expose `collection.id` and make `collection.tmdbId` nullable |
| `app/api/asset-folders/[id]/editor/save/route.ts` | **Modify** | Season poster filename, cache bust, `seasonPosterStates` upsert |
| `components/poster-editor-dialog.tsx` | **Modify** | Import shared types; three queries; unified images; season selector; season filter toggle; save with seasonNumber; info query invalidation |

---

## Task 1: Shared `lib/tmdb-images.ts`

**Skills:** none

**Files:**
- Create: `lib/tmdb-images.ts`
- Create: `lib/__tests__/tmdb-images.test.ts`

- [ ] **Step 1: Create `lib/tmdb-images.ts`**

```ts
// lib/tmdb-images.ts

export type TmdbImage = {
  filePath: string
  isoLang: string | null
  aspectRatio: number
  width: number
  height: number
  voteAverage: number
  fileType?: string
  seasonNumber: number | null
}

export type TmdbImagesResponse = {
  posters: TmdbImage[]
  backdrops: TmdbImage[]
  logos: TmdbImage[]
}

/** Maps a raw TMDB image record. seasonNumber defaults to null. */
export function mapImage(
  r: Record<string, unknown>,
  seasonNumber: number | null = null
): TmdbImage {
  return {
    filePath: r.file_path as string,
    isoLang: (r.iso_639_1 as string | null) ?? null,
    aspectRatio: r.aspect_ratio as number,
    width: r.width as number,
    height: r.height as number,
    voteAverage: r.vote_average as number,
    fileType: r.file_type as string | undefined,
    seasonNumber,
  }
}

/** Returns a new array sorted by voteAverage descending. Does not mutate. */
export function sortByVoteDesc<T extends { voteAverage: number }>(images: T[]): T[] {
  return [...images].sort((a, b) => b.voteAverage - a.voteAverage)
}
```

- [ ] **Step 2: Write tests in `lib/__tests__/tmdb-images.test.ts`**

```ts
// @vitest-environment node
import { describe, it, expect } from "vitest"
import { mapImage, sortByVoteDesc } from "@/lib/tmdb-images"

describe("mapImage", () => {
  it("maps all fields with seasonNumber null by default", () => {
    const raw = {
      file_path: "/abc.jpg",
      iso_639_1: "en",
      aspect_ratio: 0.667,
      width: 500,
      height: 750,
      vote_average: 5.4,
      file_type: ".jpg",
    }
    expect(mapImage(raw)).toEqual({
      filePath: "/abc.jpg",
      isoLang: "en",
      aspectRatio: 0.667,
      width: 500,
      height: 750,
      voteAverage: 5.4,
      fileType: ".jpg",
      seasonNumber: null,
    })
  })

  it("accepts explicit seasonNumber", () => {
    const raw = { file_path: "/s.jpg", iso_639_1: null, aspect_ratio: 0.667, width: 500, height: 750, vote_average: 3.0 }
    expect(mapImage(raw, 2).seasonNumber).toBe(2)
  })

  it("maps null iso_639_1 to null isoLang", () => {
    const raw = { file_path: "/a.jpg", iso_639_1: null, aspect_ratio: 1, width: 100, height: 100, vote_average: 0 }
    expect(mapImage(raw).isoLang).toBeNull()
  })

  it("leaves fileType undefined when absent from raw", () => {
    const raw = { file_path: "/a.jpg", iso_639_1: null, aspect_ratio: 1, width: 100, height: 100, vote_average: 0 }
    expect(mapImage(raw).fileType).toBeUndefined()
  })
})

describe("sortByVoteDesc", () => {
  it("sorts descending by voteAverage", () => {
    const imgs = [
      { voteAverage: 3.0, filePath: "c" },
      { voteAverage: 7.5, filePath: "a" },
      { voteAverage: 5.0, filePath: "b" },
    ]
    const sorted = sortByVoteDesc(imgs)
    expect(sorted.map((i) => i.filePath)).toEqual(["a", "b", "c"])
  })

  it("does not mutate the original array", () => {
    const imgs = [{ voteAverage: 1, filePath: "x" }, { voteAverage: 2, filePath: "y" }]
    const original = [...imgs]
    sortByVoteDesc(imgs)
    expect(imgs).toEqual(original)
  })

  it("returns empty array unchanged", () => {
    expect(sortByVoteDesc([])).toEqual([])
  })
})
```

- [ ] **Step 3: Run tests — expect PASS**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run lib/__tests__/tmdb-images.test.ts
```

Expected: all 7 tests pass.

- [ ] **Step 4: Commit**

```bash
git add lib/tmdb-images.ts lib/__tests__/tmdb-images.test.ts
git commit -m "feat: add shared lib/tmdb-images.ts with TmdbImage, mapImage, sortByVoteDesc"
```

---

## Task 2: Migrate `app/api/tmdb/images/route.ts`

**Skills:** none

**Files:**
- Modify: `app/api/tmdb/images/route.ts`

- [ ] **Step 1: Replace local definitions with import and apply sort**

Open `app/api/tmdb/images/route.ts`. The current file has a local `TmdbImage` type (lines ~7–16) and a local `mapImage` function (lines ~18–28). Replace the top of the file and the return statement as follows:

```ts
// app/api/tmdb/images/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { getSettings } from "@/lib/db"
import { logger } from "@/lib/logger"
import { mapImage, sortByVoteDesc } from "@/lib/tmdb-images"

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const tmdbId = searchParams.get("tmdbId")
  const mediaType = searchParams.get("mediaType")

  if (!tmdbId || !mediaType) {
    return NextResponse.json({ error: "tmdbId and mediaType are required" }, { status: 400 })
  }
  if (mediaType !== "movie" && mediaType !== "tv") {
    return NextResponse.json({ error: "mediaType must be movie or tv" }, { status: 400 })
  }

  const settings = getSettings()
  const apiKey = settings?.tmdbApiKey ?? ""
  if (!apiKey) {
    return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 503 })
  }

  // Validate tmdbId is a positive integer — injected into URL path, must not contain separators
  const tmdbIdNum = parseInt(tmdbId, 10)
  if (isNaN(tmdbIdNum) || tmdbIdNum <= 0 || String(tmdbIdNum) !== tmdbId) {
    return NextResponse.json({ error: "tmdbId must be a positive integer" }, { status: 400 })
  }

  const allLogoLangs = searchParams.get("allLogoLangs") === "true"
  const langParam = allLogoLangs ? "" : "&include_image_language=en,null"
  const url = `https://api.themoviedb.org/3/${mediaType}/${tmdbIdNum}/images?api_key=${apiKey}${langParam}`
  const t0 = Date.now()
  const res = await fetch(url)
  if (!res.ok) {
    logger.warn({ msg: "tmdb_images_upstream_error", tmdbId: tmdbIdNum, mediaType, status: res.status, ms: Date.now() - t0 })
    return NextResponse.json({ error: "TMDB upstream error" }, { status: res.status })
  }
  logger.debug({ msg: "tmdb_images_ok", tmdbId: tmdbIdNum, mediaType, allLogoLangs, ms: Date.now() - t0 })

  const data = (await res.json()) as {
    posters?: Record<string, unknown>[]
    backdrops?: Record<string, unknown>[]
    logos?: Record<string, unknown>[]
  }

  return NextResponse.json({
    posters: sortByVoteDesc((data.posters ?? []).map((r) => mapImage(r))),
    backdrops: sortByVoteDesc((data.backdrops ?? []).map((r) => mapImage(r))),
    logos: sortByVoteDesc((data.logos ?? []).map((r) => mapImage(r))),
  })
}
```

- [ ] **Step 2: Run typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | head -30
```

Expected: no errors referencing `tmdb/images/route.ts`.

- [ ] **Step 3: Commit**

```bash
git add app/api/tmdb/images/route.ts
git commit -m "refactor: migrate tmdb/images route to shared lib, add sort, reject collection mediaType"
```

---

## Task 3: New route `GET /api/tmdb/collection-images`

**Skills:** none

**Files:**
- Create: `app/api/tmdb/collection-images/route.ts`

- [ ] **Step 1: Create the route**

```ts
// app/api/tmdb/collection-images/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { and, eq } from "drizzle-orm"
import { db, getSettings } from "@/lib/db"
import { collectionMembers, plexCollections, posterMatches } from "@/lib/schema"
import { mapImage, sortByVoteDesc, type TmdbImage, type TmdbImagesResponse } from "@/lib/tmdb-images"
import { logger } from "@/lib/logger"

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const collectionId = searchParams.get("collectionId")
  if (!collectionId) {
    return NextResponse.json({ error: "collectionId is required" }, { status: 400 })
  }

  const settings = getSettings()
  const apiKey = settings?.tmdbApiKey ?? ""
  if (!apiKey) {
    return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 503 })
  }

  const allLogoLangs = searchParams.get("allLogoLangs") === "true"
  const langParam = allLogoLangs ? "" : "&include_image_language=en,null"

  // 1. Look up the collection row
  const collectionRow = db
    .select()
    .from(plexCollections)
    .where(eq(plexCollections.id, collectionId))
    .get()
  if (!collectionRow) {
    return NextResponse.json({ error: "Collection not found" }, { status: 404 })
  }
  const { folderId, tmdbId } = collectionRow

  // 2. Look up all members
  const memberRows = db
    .select()
    .from(collectionMembers)
    .where(eq(collectionMembers.collectionId, collectionId))
    .all()

  // 3. Resolve member tmdbIds via posterMatches (same folderId)
  type MemberMatch = { tmdbId: number; mediaType: string; memberTitle: string }
  const memberMatches: MemberMatch[] = []
  for (const { memberTitle } of memberRows) {
    const match = db
      .select()
      .from(posterMatches)
      .where(and(eq(posterMatches.folderId, folderId), eq(posterMatches.title, memberTitle)))
      .get()
    if (match) {
      memberMatches.push({ tmdbId: match.tmdbId, mediaType: match.mediaType, memberTitle })
    }
  }

  // 4. Fire all fetches in parallel
  type FetchResult = { posters: TmdbImage[]; backdrops: TmdbImage[]; logos: TmdbImage[] }

  async function fetchCollection(): Promise<FetchResult | null> {
    if (tmdbId == null) return null
    try {
      const url = `https://api.themoviedb.org/3/collection/${tmdbId}/images?api_key=${apiKey}`
      const res = await fetch(url)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const data = (await res.json()) as {
        posters?: Record<string, unknown>[]
        backdrops?: Record<string, unknown>[]
      }
      return {
        posters: (data.posters ?? []).map((r) => mapImage(r, null)),
        backdrops: (data.backdrops ?? []).map((r) => mapImage(r, null)),
        logos: [],
      }
    } catch (err) {
      logger.warn({ msg: "collection_images_fetch_failed", collectionId, err: String(err) })
      return null
    }
  }

  async function fetchMember(m: MemberMatch): Promise<FetchResult | null> {
    try {
      const url = `https://api.themoviedb.org/3/${m.mediaType}/${m.tmdbId}/images?api_key=${apiKey}${langParam}`
      const res = await fetch(url)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const data = (await res.json()) as {
        posters?: Record<string, unknown>[]
        backdrops?: Record<string, unknown>[]
        logos?: Record<string, unknown>[]
      }
      return {
        posters: (data.posters ?? []).map((r) => mapImage(r, null)),
        backdrops: (data.backdrops ?? []).map((r) => mapImage(r, null)),
        logos: (data.logos ?? []).map((r) => mapImage(r, null)),
      }
    } catch (err) {
      logger.debug({ msg: "collection_member_images_fetch_failed", collectionId, memberTitle: m.memberTitle, err: String(err) })
      return null
    }
  }

  const [collectionResult, ...memberResults] = await Promise.all([
    fetchCollection(),
    ...memberMatches.map(fetchMember),
  ])

  // 5. Assemble — collection first, members second within each group
  const collPosters  = collectionResult?.posters   ?? []
  const collBackdrops = collectionResult?.backdrops ?? []
  const memberPosters  = memberResults.flatMap((r) => r?.posters   ?? [])
  const memberBackdrops = memberResults.flatMap((r) => r?.backdrops ?? [])
  const memberLogos    = memberResults.flatMap((r) => r?.logos     ?? [])

  const response: TmdbImagesResponse = {
    posters:   [...sortByVoteDesc(collPosters),   ...sortByVoteDesc(memberPosters)],
    backdrops: [...sortByVoteDesc(collBackdrops), ...sortByVoteDesc(memberBackdrops)],
    logos:     sortByVoteDesc(memberLogos),
  }

  return NextResponse.json(response)
}
```

- [ ] **Step 2: Run typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | head -30
```

Expected: no errors referencing `collection-images/route.ts`.

- [ ] **Step 3: Commit**

```bash
git add app/api/tmdb/collection-images/route.ts
git commit -m "feat: add GET /api/tmdb/collection-images route"
```

---

## Task 4: New route `GET /api/tmdb/tv-images`

**Skills:** none

**Files:**
- Create: `app/api/tmdb/tv-images/route.ts`

- [ ] **Step 1: Create the route**

```ts
// app/api/tmdb/tv-images/route.ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { and, eq } from "drizzle-orm"
import { db, getSettings } from "@/lib/db"
import { mediaItems } from "@/lib/schema"
import { mapImage, sortByVoteDesc, type TmdbImage, type TmdbImagesResponse } from "@/lib/tmdb-images"
import { logger } from "@/lib/logger"

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const tmdbIdRaw = searchParams.get("tmdbId")

  if (!tmdbIdRaw) {
    return NextResponse.json({ error: "tmdbId is required" }, { status: 400 })
  }
  const tmdbId = parseInt(tmdbIdRaw, 10)
  if (isNaN(tmdbId) || tmdbId <= 0 || String(tmdbId) !== tmdbIdRaw) {
    return NextResponse.json({ error: "tmdbId must be a positive integer" }, { status: 400 })
  }

  const settings = getSettings()
  const apiKey = settings?.tmdbApiKey ?? ""
  if (!apiKey) {
    return NextResponse.json({ error: "TMDB API key is not configured" }, { status: 503 })
  }

  const allLogoLangs = searchParams.get("allLogoLangs") === "true"
  const langParam = allLogoLangs ? "" : "&include_image_language=en,null"

  // 1. Look up season list from mediaItems
  const mediaRow = db
    .select()
    .from(mediaItems)
    .where(and(eq(mediaItems.tmdbId, tmdbId), eq(mediaItems.mediaType, "tv")))
    .get()

  let seasonNumbers: number[] = []
  if (mediaRow?.seasons) {
    try {
      const parsed = JSON.parse(mediaRow.seasons) as { season_number: number }[]
      seasonNumbers = parsed.map((s) => s.season_number)
    } catch {
      // malformed JSON — treat as no seasons, not an error
    }
  }

  // 2. Fire all fetches in parallel
  type FetchResult = { posters: TmdbImage[]; backdrops: TmdbImage[]; logos: TmdbImage[] }

  async function fetchShow(): Promise<FetchResult | null> {
    try {
      const url = `https://api.themoviedb.org/3/tv/${tmdbId}/images?api_key=${apiKey}${langParam}`
      const res = await fetch(url)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const data = (await res.json()) as {
        posters?: Record<string, unknown>[]
        backdrops?: Record<string, unknown>[]
        logos?: Record<string, unknown>[]
      }
      return {
        posters:   (data.posters   ?? []).map((r) => mapImage(r, null)),
        backdrops: (data.backdrops ?? []).map((r) => mapImage(r, null)),
        logos:     (data.logos     ?? []).map((r) => mapImage(r, null)),
      }
    } catch (err) {
      logger.warn({ msg: "tv_show_images_fetch_failed", tmdbId, err: String(err) })
      return null
    }
  }

  async function fetchSeason(seasonNumber: number): Promise<TmdbImage[]> {
    try {
      const url = `https://api.themoviedb.org/3/tv/${tmdbId}/season/${seasonNumber}/images?api_key=${apiKey}`
      const res = await fetch(url)
      if (!res.ok) throw new Error(`status ${res.status}`)
      const data = (await res.json()) as { posters?: Record<string, unknown>[] }
      return (data.posters ?? []).map((r) => mapImage(r, seasonNumber))
    } catch (err) {
      logger.debug({ msg: "tv_season_images_fetch_failed", tmdbId, seasonNumber, err: String(err) })
      return []
    }
  }

  const [showResult, ...seasonResults] = await Promise.all([
    fetchShow(),
    ...seasonNumbers.map(fetchSeason),
  ])

  const showPosters   = showResult?.posters   ?? []
  const showBackdrops = showResult?.backdrops ?? []
  const showLogos     = showResult?.logos     ?? []
  // All season posters flat, in season order (each tagged with its seasonNumber)
  const allSeasonPosters = seasonResults.flat()

  const response: TmdbImagesResponse = {
    posters:   [...sortByVoteDesc(showPosters), ...sortByVoteDesc(allSeasonPosters)],
    backdrops: sortByVoteDesc(showBackdrops),
    logos:     sortByVoteDesc(showLogos),
  }

  return NextResponse.json(response)
}
```

- [ ] **Step 2: Run typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | head -30
```

Expected: no errors referencing `tv-images/route.ts`.

- [ ] **Step 3: Commit**

```bash
git add app/api/tmdb/tv-images/route.ts
git commit -m "feat: add GET /api/tmdb/tv-images route"
```

---

## Task 5: Info route — expose `collection.id` and nullable `tmdbId`

**Skills:** none

**Files:**
- Modify: `app/api/asset-folders/[id]/posters/[title]/info/route.ts`

The current route (line ~115) builds the `collection` field as:

```ts
collection:
  collectionRow?.tmdbId != null
    ? { tmdbId: collectionRow.tmdbId }
    : null,
```

This hides collections that haven't been TMDB-matched yet. The dialog needs `collection.id` to call the `collection-images` route, and should receive the collection object regardless of whether `tmdbId` is set.

- [ ] **Step 1: Update the `collection` field in the response object**

Find the `collection:` line near the bottom of the response object (just before `return NextResponse.json(response)`) and replace it:

```ts
      collection: collectionRow
        ? { id: collectionRow.id, tmdbId: collectionRow.tmdbId ?? null }
        : null,
```

- [ ] **Step 2: Run typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | head -30
```

Expected: no errors (the dialog's `PosterInfoResponse.collection` will be fixed in Task 6).

- [ ] **Step 3: Commit**

```bash
git add app/api/asset-folders/[id]/posters/[title]/info/route.ts
git commit -m "feat: expose collection.id and nullable tmdbId in poster info route"
```

---

## Task 6: Dialog — shared types, three queries, unified images

**Skills:** `shadcn`, `tanstack-query`

**Files:**
- Modify: `components/poster-editor-dialog.tsx`

This task migrates the dialog's local types to the shared lib and replaces the single `tmdb-images` query with three conditional queries unified into `images`/`imagesLoading`.

- [ ] **Step 1: Load skills**

Read `.agents/skills/shadcn/SKILL.md` and `.agents/skills/tanstack-query/SKILL.md` in full.

- [ ] **Step 2: Update imports at the top of the file**

Add `useQueryClient` to the react-query import. Add the shared lib import. The current import block starts with `"use client"` and has `import { useQuery, useMutation } from "@tanstack/react-query"`.

Replace:
```ts
import { useQuery, useMutation } from "@tanstack/react-query"
```
With:
```ts
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
```

After the existing `import { cn } from "@/lib/utils"` line, add:
```ts
import type { TmdbImage, TmdbImagesResponse } from "@/lib/tmdb-images"
```

- [ ] **Step 3: Update `TmdbImage`, `TmdbImagesResponse`, and `PosterInfoResponse` types**

Remove the local `TmdbImage` type (lines ~48–56) and `TmdbImagesResponse` type (lines ~58–62) — they are now imported from `@/lib/tmdb-images`.

Update the `PosterInfoResponse.collection` field type from:
```ts
  collection: { tmdbId: number } | null
```
to:
```ts
  collection: { id: string; tmdbId: number | null } | null
```

- [ ] **Step 4: Replace the `tmdb-images` query with three conditional queries**

Find the existing query block (the `const { data: images, isLoading: imagesLoading } = useQuery<TmdbImagesResponse>` block that uses `queryKey: ["tmdb-images", tmdbId, mediaType, allLanguagesLogos]`). Also remove the `tmdbId` and `mediaType` derived vars above it (they are constructed from `info?.match?.tmdbId ?? info?.collection?.tmdbId` etc — these will no longer be needed for the query key).

Replace the entire block (the two derived vars and the one query) with:

```ts
  const { data: rawImages, isLoading: rawImagesLoading } = useQuery<TmdbImagesResponse>({
    queryKey: ["tmdb-images", info?.match?.tmdbId, allLanguagesLogos],
    queryFn: async () => {
      const params = new URLSearchParams({
        tmdbId: String(info!.match!.tmdbId),
        mediaType: "movie",
      })
      if (allLanguagesLogos) params.set("allLogoLangs", "true")
      const res = await fetch(`/api/tmdb/images?${params.toString()}`)
      if (!res.ok) throw new Error(`${res.status}`)
      return res.json() as Promise<TmdbImagesResponse>
    },
    enabled: open && info?.match?.mediaType === "movie",
    staleTime: 30 * 60 * 1000,
  })

  const { data: collectionImages, isLoading: collectionImagesLoading } = useQuery<TmdbImagesResponse>({
    queryKey: ["collection-images", info?.collection?.id, allLanguagesLogos],
    queryFn: async () => {
      const params = new URLSearchParams({ collectionId: info!.collection!.id })
      if (allLanguagesLogos) params.set("allLogoLangs", "true")
      const res = await fetch(`/api/tmdb/collection-images?${params.toString()}`)
      if (!res.ok) throw new Error(`${res.status}`)
      return res.json() as Promise<TmdbImagesResponse>
    },
    enabled: open && !!info?.collection,
    staleTime: 30 * 60 * 1000,
  })

  const { data: tvImages, isLoading: tvImagesLoading } = useQuery<TmdbImagesResponse>({
    queryKey: ["tv-images", info?.match?.tmdbId, allLanguagesLogos],
    queryFn: async () => {
      const params = new URLSearchParams({ tmdbId: String(info!.match!.tmdbId) })
      if (allLanguagesLogos) params.set("allLogoLangs", "true")
      const res = await fetch(`/api/tmdb/tv-images?${params.toString()}`)
      if (!res.ok) throw new Error(`${res.status}`)
      return res.json() as Promise<TmdbImagesResponse>
    },
    enabled: open && info?.match?.mediaType === "tv",
    staleTime: 30 * 60 * 1000,
  })

  const images = info?.collection
    ? collectionImages
    : info?.match?.mediaType === "tv"
      ? tvImages
      : rawImages

  const imagesLoading = info?.collection
    ? collectionImagesLoading
    : info?.match?.mediaType === "tv"
      ? tvImagesLoading
      : rawImagesLoading
```

> **Cleanup:** Remove the now-unused `tmdbId` derived var (line 348) and the `mediaType` derived var (line 349). Both are only referenced inside the old single query that just got replaced.

- [ ] **Step 5: Fix the two JSX Empty-state guards that reference the removed `tmdbId` var**

There are exactly two occurrences of `tmdbId !== null` in the JSX — one for images, one for logos. Replace both.

**Images empty state** (find):
```tsx
                    filteredImages.length === 0 && tmdbId !== null ? (
```
Replace with:
```tsx
                    filteredImages.length === 0 && images !== undefined ? (
```

**Logos empty state** (find):
```tsx
                    filteredLogos.length === 0 && tmdbId !== null ? (
```
Replace with:
```tsx
                    filteredLogos.length === 0 && images !== undefined ? (
```

The semantics are equivalent: `tmdbId !== null` was true whenever a TMDB fetch was possible; `images !== undefined` is true once any of the three queries has returned data. Both are false while the query hasn't run (no match, no collection) and false while loading (data is still `undefined`).

- [ ] **Step 6: Add `useQueryClient` call inside the component**

Directly inside `PosterEditorDialog`, after the `const { refreshCard } = usePosterLoading()` line, add:

```ts
  const queryClient = useQueryClient()
```

- [ ] **Step 7: Run typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | head -40
```

Expected: no errors in `poster-editor-dialog.tsx`.

- [ ] **Step 8: Commit**

```bash
git add components/poster-editor-dialog.tsx
git commit -m "feat: migrate dialog to shared types and add three conditional image queries"
```

---

## Task 7: Dialog — season selector dropdown

**Skills:** `shadcn`

**Files:**
- Modify: `components/poster-editor-dialog.tsx`

- [ ] **Step 1: Load skill**

Read `.agents/skills/shadcn/SKILL.md` in full.

- [ ] **Step 2: Add Select import to the dialog**

The dialog currently imports from many shadcn components. Add the Select components:

```ts
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
```

Also add the lucide icons that will be used for season status:

```ts
import { Ban, Check, CheckCircle2, ChevronsUpDown, Upload, XCircle } from "lucide-react"
```

(Replace the existing lucide import line which has `Ban, Check, ChevronsUpDown, Upload`.)

- [ ] **Step 3: Add state and derived vars**

Inside `PosterEditorDialog`, after the existing state declarations (after `const [templateOpen, setTemplateOpen]` block), add:

```ts
  const [selectedSeasonNumber, setSelectedSeasonNumber] = React.useState<number | null>(null)
  const [seasonImagesFilter, setSeasonImagesFilter] = React.useState(true)

  const hasSeasonsForEditor =
    info?.match?.mediaType === "tv" && (info?.seasons.length ?? 0) > 0

  const isTv = info?.match?.mediaType === "tv"
```

- [ ] **Step 4: Add `useEffect`s for state reset**

After the existing `useEffect` blocks (the ones for revoking blob URLs and resetting phase on `selectedImage`/`selectedLogo` changes), add:

```ts
  // Reset season state when dialog closes
  React.useEffect(() => {
    if (!open) {
      setSelectedSeasonNumber(null)
      setSeasonImagesFilter(true)
    }
  }, [open])

  // Reset season selection when a different title is opened
  React.useEffect(() => {
    setSelectedSeasonNumber(null)
  }, [dirTitle])

  // Clear preview when season changes — it was generated for a different context
  React.useEffect(() => {
    if (phase === "previewed") {
      setPhase("ready")
      setPreviewKey(null)
      setPreviewUrl(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSeasonNumber])
```

- [ ] **Step 5: Add the season selector to the JSX**

In the JSX, find the template selector Popover block (ends with `</Popover>`). After that closing tag and before the `<Tabs ...>` block, insert:

```tsx
            {/* Season selector — TV only */}
            {hasSeasonsForEditor && (
              <Select
                value={selectedSeasonNumber === null ? "show" : String(selectedSeasonNumber)}
                onValueChange={(v) =>
                  setSelectedSeasonNumber(v === "show" ? null : Number(v))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="show">Show poster</SelectItem>
                  {info!.seasons.map((s) => (
                    <SelectItem key={s.seasonNumber} value={String(s.seasonNumber)}>
                      <span className="flex items-center gap-1.5">
                        {s.hasPoster ? (
                          <CheckCircle2 className="size-3.5 text-green-500 shrink-0" />
                        ) : (
                          <XCircle className="size-3.5 text-destructive shrink-0" />
                        )}
                        {s.name ?? `Season ${s.seasonNumber}`}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
```

- [ ] **Step 6: Run typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | head -40
```

Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add components/poster-editor-dialog.tsx
git commit -m "feat: add season selector dropdown to poster editor dialog"
```

---

## Task 8: Dialog — season image filter toggle

**Skills:** `shadcn`

**Files:**
- Modify: `components/poster-editor-dialog.tsx`

- [ ] **Step 1: Load skill**

Read `.agents/skills/shadcn/SKILL.md` in full.

- [ ] **Step 2: Extend `filteredImages` memo**

Find the existing `filteredImages` useMemo block:

```ts
  const filteredImages = React.useMemo(() => {
    const base = imageTypeFilter === "posters"
      ? (images?.posters ?? [])
      : (images?.backdrops ?? [])
    return textlessFilter ? base.filter((i) => i.isoLang === null) : base
  }, [images, imageTypeFilter, textlessFilter])
```

Replace it with:

```ts
  const filteredImages = React.useMemo(() => {
    const base = imageTypeFilter === "posters"
      ? (images?.posters ?? [])
      : (images?.backdrops ?? [])

    const afterTextless = textlessFilter ? base.filter((i) => i.isoLang === null) : base

    if (!isTv || !seasonImagesFilter) return afterTextless

    return afterTextless.filter(
      (i) => i.seasonNumber === null || i.seasonNumber === selectedSeasonNumber
    )
  }, [images, imageTypeFilter, textlessFilter, isTv, seasonImagesFilter, selectedSeasonNumber])
```

- [ ] **Step 3: Add the season filter toggle to the filters row in JSX**

Find the filters row block that renders the Textless toggle:

```tsx
              {activeTab === "images" && (
                <Toggle
                  pressed={textlessFilter}
                  onPressedChange={setTextlessFilter}
                  size="sm"
                >
                  Textless
                </Toggle>
              )}
```

After that block (still inside the filters `<div>`), add:

```tsx
              {activeTab === "images" && hasSeasonsForEditor && (
                <Toggle
                  pressed={seasonImagesFilter}
                  onPressedChange={setSeasonImagesFilter}
                  size="sm"
                >
                  {selectedSeasonNumber !== null ? "This season" : "Show only"}
                </Toggle>
              )}
```

- [ ] **Step 4: Run typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | head -40
```

Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add components/poster-editor-dialog.tsx
git commit -m "feat: add season image filter toggle to poster editor dialog"
```

---

## Task 9: Save route — season poster support

**Skills:** none

**Files:**
- Modify: `app/api/asset-folders/[id]/editor/save/route.ts`

- [ ] **Step 1: Update imports**

The save route currently has these two import lines (among others):
```ts
import { getAssetFolderById } from "@/lib/db"
import { thumbCachePath } from "@/lib/thumbnails"
```

Replace the `@/lib/db` import:
```ts
// find:
import { getAssetFolderById } from "@/lib/db"
// replace with:
import { db, getAssetFolderById } from "@/lib/db"
```

Replace the `@/lib/thumbnails` import:
```ts
// find:
import { thumbCachePath } from "@/lib/thumbnails"
// replace with:
import { thumbCachePath, seasonThumbCachePath } from "@/lib/thumbnails"
```

Add a new import line (there is currently no `@/lib/schema` import in this file):
```ts
import { seasonPosterStates } from "@/lib/schema"
```

- [ ] **Step 2: Extend body schema with `seasonNumber`**

Find:
```ts
const bodySchema = z.object({
  previewKey: z.string()
    .startsWith(PREVIEW_FILE_PREFIX)
    .refine((k) => !k.includes("/") && !k.includes("\\"), "No separators allowed"),
  title: z.string().min(1),
})
```

Replace with:
```ts
const bodySchema = z.object({
  previewKey: z.string()
    .startsWith(PREVIEW_FILE_PREFIX)
    .refine((k) => !k.includes("/") && !k.includes("\\"), "No separators allowed"),
  title: z.string().min(1),
  seasonNumber: z.number().int().min(0).optional(),
})
```

- [ ] **Step 3: Destructure `seasonNumber` and update filename + cache bust logic**

Find:
```ts
  const { previewKey, title } = parsed.data
```
Replace with:
```ts
  const { previewKey, title, seasonNumber } = parsed.data
```

Find the `posterFilename` / `posterDest` block:
```ts
  const posterFilename =
    POSTER_FILENAMES.find((name) => existsSync(join(titleDir, name))) ?? "poster.png"
  const posterDest = join(titleDir, posterFilename)
```
Replace with:
```ts
  const posterFilename = seasonNumber !== undefined
    ? `Season${seasonNumber}.png`
    : POSTER_FILENAMES.find((name) => existsSync(join(titleDir, name))) ?? "poster.png"
  const posterDest = join(titleDir, posterFilename)
```

Find the logging lines inside `copyFileSync` try/catch:
```ts
    logger.info({ msg: "poster_saved", folderId: id, title: decodedTitle, dest: posterDest })
```
Replace with:
```ts
    logger.info({ msg: "poster_saved", folderId: id, title: decodedTitle, dest: posterDest, ...(seasonNumber !== undefined ? { seasonNumber } : {}) })
```

Find:
```ts
    logger.error({ msg: "poster_save_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err) })
```
Replace with:
```ts
    logger.error({ msg: "poster_save_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err), ...(seasonNumber !== undefined ? { seasonNumber } : {}) })
```

- [ ] **Step 4: Update cache bust to use season path when applicable**

Find:
```ts
  const cachePath = thumbCachePath(id, decodedTitle)
  try {
    if (existsSync(cachePath)) unlinkSync(cachePath)
  } catch (err) {
    logger.warn({ msg: "thumb_cache_bust_failed", cachePath, err: String(err) })
  }
```
Replace with:
```ts
  const cachePath = seasonNumber !== undefined
    ? seasonThumbCachePath(id, decodedTitle, seasonNumber)
    : thumbCachePath(id, decodedTitle)
  try {
    if (existsSync(cachePath)) unlinkSync(cachePath)
  } catch (err) {
    logger.warn({ msg: "thumb_cache_bust_failed", cachePath, err: String(err) })
  }
```

- [ ] **Step 5: Add `seasonPosterStates` upsert after cache bust, before the `return`**

Directly before `return NextResponse.json({ ok: true })`, add:

```ts
  // If a season poster was saved, update seasonPosterStates directly (no TMDB re-fetch needed)
  if (seasonNumber !== undefined) {
    try {
      db.insert(seasonPosterStates)
        .values({ folderId: id, dirTitle: decodedTitle, seasonNumber, hasPoster: true })
        .onConflictDoUpdate({
          target: [seasonPosterStates.folderId, seasonPosterStates.dirTitle, seasonPosterStates.seasonNumber],
          set: { hasPoster: true },
        })
        .run()
    } catch (err) {
      logger.warn({ msg: "season_poster_state_update_failed", folderId: id, title: decodedTitle, seasonNumber, err: String(err) })
    }
  }
```

- [ ] **Step 6: Run typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | head -40
```

Expected: no errors in `editor/save/route.ts`.

- [ ] **Step 7: Commit**

```bash
git add app/api/asset-folders/[id]/editor/save/route.ts
git commit -m "feat: extend save route with season poster filename, cache bust, and seasonPosterStates upsert"
```

---

## Task 10: Dialog — season save + info query invalidation

**Skills:** `tanstack-query`

**Files:**
- Modify: `components/poster-editor-dialog.tsx`

- [ ] **Step 1: Load skill**

Read `.agents/skills/tanstack-query/SKILL.md` in full.

- [ ] **Step 2: Update save mutation to include `seasonNumber` and invalidate info query**

Find the `saveMutation` block:

```ts
  const saveMutation = useMutation({
    mutationFn: () =>
      fetch(`/api/asset-folders/${folderId}/editor/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ previewKey, title: encodedTitle }),
      }).then(async (r) => {
        if (!r.ok) throw new Error(`${r.status}`)
        return r.json() as Promise<{ ok: boolean }>
      }),
    onMutate: () => { setPhase("saving"); setErrorMessage(null) },
    onSuccess: () => { void refreshCard(dirTitle); onOpenChange(false) },
    onError: () => {
      setPhase("previewed")
      setErrorMessage("Save failed — please try again")
    },
  })
```

Replace with:

```ts
  const saveMutation = useMutation({
    mutationFn: () =>
      fetch(`/api/asset-folders/${folderId}/editor/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          previewKey,
          title: encodedTitle,
          ...(selectedSeasonNumber !== null ? { seasonNumber: selectedSeasonNumber } : {}),
        }),
      }).then(async (r) => {
        if (!r.ok) throw new Error(`${r.status}`)
        return r.json() as Promise<{ ok: boolean }>
      }),
    onMutate: () => { setPhase("saving"); setErrorMessage(null) },
    onSuccess: () => {
      if (selectedSeasonNumber !== null) {
        void queryClient.invalidateQueries({ queryKey: ["poster-info", folderId, dirTitle] })
      }
      void refreshCard(dirTitle)
      onOpenChange(false)
    },
    onError: () => {
      setPhase("previewed")
      setErrorMessage("Save failed — please try again")
    },
  })
```

- [ ] **Step 3: Run typecheck**

```bash
cd /mnt/user/projects/git/posterama && npm run typecheck 2>&1 | head -40
```

Expected: no errors.

- [ ] **Step 4: Run full test suite**

```bash
cd /mnt/user/projects/git/posterama && npx vitest run 2>&1 | tail -20
```

Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add components/poster-editor-dialog.tsx
git commit -m "feat: include seasonNumber in save mutation and invalidate poster-info query after season save"
```

---

## Self-review

### Spec coverage check

| Spec requirement | Task |
|---|---|
| Shared `lib/tmdb-images.ts` with `TmdbImage`, `mapImage`, `sortByVoteDesc` | Task 1 |
| Migrate `tmdb/images` route to shared lib + sort + reject `collection` | Task 2 |
| New `collection-images` route — 400/404/503, parallel fetches, no lang param on collection | Task 3 |
| New `tv-images` route — strict `tmdbId` validation, JSON parse safety, show + season fetches, `allSeasonPosters` flat array | Task 4 |
| Info route: expose `collection.id`, nullable `tmdbId` | Task 5 |
| Dialog: import shared types, `PosterInfoResponse.collection` updated | Task 6 |
| Dialog: three queries + unified `images`/`imagesLoading` | Task 6 |
| `useQueryClient` in component | Task 6 |
| `hasSeasonsForEditor` and `isTv` derived vars | Task 7 |
| Season selector with `CheckCircle2`/`XCircle`, `useEffect` resets | Task 7 |
| Season image filter toggle with correct label | Task 8 |
| `filteredImages` extended with season filter | Task 8 |
| Save route: `seasonNumber` schema field | Task 9 |
| Save route: season filename | Task 9 |
| Save route: season cache bust | Task 9 |
| Save route: `seasonPosterStates` upsert | Task 9 |
| Save route: log `seasonNumber` field | Task 9 |
| Save mutation: include `seasonNumber` | Task 10 |
| Info query invalidation after season save | Task 10 |

All spec sections covered. ✓

### Placeholder scan

No TBDs, no "similar to Task N" references, all code blocks present. ✓

### Type consistency check

- `TmdbImage` — defined once in `lib/tmdb-images.ts`, imported everywhere else. ✓
- `TmdbImagesResponse` — same. ✓
- `mapImage(r, seasonNumber?)` — signature matches all call sites in Tasks 3 and 4. ✓
- `sortByVoteDesc` — generic `<T extends { voteAverage: number }>`, used consistently. ✓
- `collection: { id: string; tmdbId: number | null } | null` — set in Task 5 route, set in Task 6 dialog type. ✓
- `selectedSeasonNumber: number | null` — used in Tasks 7, 8, 10 consistently. ✓
- `hasSeasonsForEditor` / `isTv` — derived in Task 7, referenced in Tasks 8 and 7. ✓
- `seasonNumber` in save body (`number | undefined`) — schema uses `.optional()`, Task 9 serialises with spread, Task 10 checks `!== null`. ✓
