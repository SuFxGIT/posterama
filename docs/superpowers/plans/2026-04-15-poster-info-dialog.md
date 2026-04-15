# Poster Info Dialog Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an "Info" action to every poster card's `…` menu that opens a dialog showing all DB metadata for that item, with a season carousel for TV shows.

**Architecture:** New `GET /api/asset-folders/[id]/posters/[title]/info` route queries `posterMatches`, `mediaItems`, and `seasonPosterStates` with three separate select calls. A new `GET /api/asset-folders/[id]/thumb/[title]/season/[n]` route generates season thumbnails on demand using the same Sharp/WebP pipeline as the main thumb route. The `PosterInfoDialog` component fetches lazily via TanStack Query (`enabled: open`) and uses the Poster-in-Header layout with a scrollable metadata body.

**Tech Stack:** Next.js App Router route handlers, Drizzle ORM (better-sqlite3), TanStack Query v5, shadcn/ui (Dialog, Badge, Separator, Popover, Carousel), Sharp, lucide-react

---

## Task 1: Install shadcn Carousel component

**Skills:** `shadcn`

**Files:**
- Create: `components/ui/carousel.tsx`

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `.agents/skills/shadcn/SKILL.md`

- [ ] **Step 2: Install the carousel component**

```bash
cd /mnt/user/projects/git/posterama
npx shadcn@latest add carousel
```

Confirm `components/ui/carousel.tsx` is created.

- [ ] **Step 3: Commit**

```bash
git add components/ui/carousel.tsx
git commit -m "feat: install shadcn carousel component"
```

---

## Task 2: Add `seasonThumbCachePath` helper

**Skills:** none

**Files:**
- Modify: `lib/thumbnails.ts`

- [ ] **Step 1: Refactor `thumbCachePath` and add `seasonThumbCachePath`**

The existing `thumbCachePath` and the new `seasonThumbCachePath` share the same hash computation. Extract a private helper first to avoid duplication, then add the new export.

Replace the existing `thumbCachePath` export and append the new helper in `lib/thumbnails.ts`:

```ts
/** Private: 16-char SHA-256 prefix of the decoded title used as the cache filename key. */
function titleHash(decodedTitle: string): string {
  return createHash("sha256").update(decodedTitle).digest("hex").slice(0, 16)
}

/**
 * Returns the deterministic WebP cache path for a given folder + decoded title.
 * Uses a 16-char SHA-256 prefix of the decoded title as the filename key.
 */
export function thumbCachePath(folderId: string, decodedTitle: string): string {
  return join(THUMBS_DIR, `${folderId}_${titleHash(decodedTitle)}.webp`)
}

/**
 * Returns the deterministic WebP cache path for a season poster.
 * Key format: {folderId}_{titleHash}_s{n}.webp — avoids collision with the main poster thumb.
 */
export function seasonThumbCachePath(
  folderId: string,
  decodedTitle: string,
  seasonNumber: number
): string {
  return join(THUMBS_DIR, `${folderId}_${titleHash(decodedTitle)}_s${seasonNumber}.webp`)
}
```

`createHash`, `join`, and `THUMBS_DIR` are already imported in the file — no new imports needed. The refactored `thumbCachePath` is behaviourally identical to the original.

- [ ] **Step 2: Verify TypeScript compiles**

```bash
cd /mnt/user/projects/git/posterama && npx tsc --noEmit 2>&1 | head -20
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add lib/thumbnails.ts
git commit -m "feat: add seasonThumbCachePath helper"
```

---

## Task 3: Info API route

**Skills:** `next-best-practices`, `drizzle-orm`

**Files:**
- Create: `app/api/asset-folders/[id]/posters/[title]/info/route.ts`

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `.agents/skills/next-best-practices/SKILL.md`
- `.agents/skills/drizzle-orm/SKILL.md`

- [ ] **Step 2: Create the directory and route file**

Create `app/api/asset-folders/[id]/posters/[title]/info/route.ts`:

```ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { and, asc, eq } from "drizzle-orm"
import { db, getAssetFolderById } from "@/lib/db"
import { mediaItems, posterMatches, seasonPosterStates } from "@/lib/schema"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { logger } from "@/lib/logger"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; title: string }> }
) {
  try {
    const { id, title } = await params

    const folder = getAssetFolderById(id)
    if (!folder) return new NextResponse(null, { status: 404 })

    const sanitized = sanitizeTitlePath(title, folder.path)
    if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
    const { decodedTitle } = sanitized

    // 1. posterMatches row for this folder + title
    const matchRow = db
      .select()
      .from(posterMatches)
      .where(and(eq(posterMatches.folderId, id), eq(posterMatches.title, decodedTitle)))
      .get()

    // 2. mediaItems row (only if there's a match)
    const mediaRow = matchRow
      ? db
          .select()
          .from(mediaItems)
          .where(
            and(
              eq(mediaItems.tmdbId, matchRow.tmdbId),
              eq(mediaItems.mediaType, matchRow.mediaType)
            )
          )
          .get()
      : null

    // 3. seasonPosterStates rows for this folder + title
    const seasonRows = db
      .select()
      .from(seasonPosterStates)
      .where(and(eq(seasonPosterStates.folderId, id), eq(seasonPosterStates.dirTitle, decodedTitle)))
      .orderBy(asc(seasonPosterStates.seasonNumber))
      .all()

    const response = {
      dirTitle: decodedTitle,
      folderLabel: folder.label,
      folderPath: folder.path,
      match: matchRow
        ? {
            tmdbId: matchRow.tmdbId,
            mediaType: matchRow.mediaType as "movie" | "tv",
            matchSource: matchRow.matchSource,
            matchedAt: matchRow.matchedAt,
          }
        : null,
      media: mediaRow
        ? {
            title: mediaRow.title,
            originalTitle: mediaRow.originalTitle,
            year: mediaRow.year,
            overview: mediaRow.overview,
            tagline: mediaRow.tagline,
            genres: mediaRow.genres
              ? (JSON.parse(mediaRow.genres) as { id: number; name: string }[])
              : [],
            runtime: mediaRow.runtime,
            voteAverage: mediaRow.voteAverage,
            imdbId: mediaRow.imdbId,
            certification: mediaRow.certification,
            status: mediaRow.status,
            originalLanguage: mediaRow.originalLanguage,
            numberOfSeasons: mediaRow.numberOfSeasons,
            numberOfEpisodes: mediaRow.numberOfEpisodes,
            firstAirDate: mediaRow.firstAirDate,
            lastAirDate: mediaRow.lastAirDate,
            inProduction: mediaRow.inProduction === null ? null : Boolean(mediaRow.inProduction),
            networks: mediaRow.networks
              ? (JSON.parse(mediaRow.networks) as { id: number; name: string }[])
              : [],
          }
        : null,
      seasons: seasonRows.map((r) => ({
        seasonNumber: r.seasonNumber,
        hasPoster: r.hasPoster,
      })),
    }

    return NextResponse.json(response)
  } catch (err) {
    logger.error({ msg: "poster_info_get_failed", err: err instanceof Error ? err.message : String(err) })
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
```

- [ ] **Step 3: Verify TypeScript compiles**

```bash
cd /mnt/user/projects/git/posterama && npx tsc --noEmit 2>&1 | head -20
```

Expected: no errors.

- [ ] **Step 4: Smoke-test manually**

Start the dev server and open:
`http://localhost:5174/api/asset-folders/{a-real-folder-id}/posters/{an-encoded-title}/info`

Expected: JSON response with `dirTitle`, `folderLabel`, `folderPath`, `match`, `media`, `seasons` fields.

- [ ] **Step 5: Commit**

```bash
git add app/api/asset-folders/\[id\]/posters/\[title\]/info/route.ts
git commit -m "feat: add GET /api/asset-folders/[id]/posters/[title]/info route"
```

---

## Task 4: Season thumbnail route

**Skills:** `next-best-practices`

**Files:**
- Create: `app/api/asset-folders/[id]/thumb/[title]/season/[n]/route.ts`

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `.agents/skills/next-best-practices/SKILL.md`

- [ ] **Step 2: Create the route**

Create `app/api/asset-folders/[id]/thumb/[title]/season/[n]/route.ts`:

```ts
export const dynamic = "force-dynamic"
import { NextResponse } from "next/server"
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "fs"
import { join } from "path"
import { getAssetFolderById } from "@/lib/db"
import { THUMB_W, THUMB_H, THUMB_QUALITY } from "@/lib/posters"
import { THUMBS_DIR } from "@/lib/constants"
import { seasonThumbCachePath } from "@/lib/thumbnails"
import { sanitizeTitlePath } from "@/lib/api-utils"
import { logger } from "@/lib/logger"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; title: string; n: string }> }
) {
  const { id, title, n } = await params

  const seasonNumber = parseInt(n, 10)
  if (isNaN(seasonNumber) || seasonNumber < 0) {
    return new NextResponse(null, { status: 400 })
  }

  const folder = getAssetFolderById(id)
  if (!folder) return new NextResponse(null, { status: 404 })

  const sanitized = sanitizeTitlePath(title, folder.path)
  if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
  const { decodedTitle, titleDir } = sanitized

  // Find the first matching Season{n}.* file (case-insensitive)
  const seasonRe = new RegExp(`^Season${seasonNumber}\\.`, "i")
  let seasonFilename: string | undefined
  try {
    seasonFilename = readdirSync(titleDir).find((f) => seasonRe.test(f))
  } catch {
    return new NextResponse(null, { status: 404 })
  }
  if (!seasonFilename) return new NextResponse(null, { status: 404 })

  const sourcePath = join(titleDir, seasonFilename)
  const cachePath = seasonThumbCachePath(id, decodedTitle, seasonNumber)

  const cacheExists = existsSync(cachePath)
  const sourceNewer = cacheExists
    ? statSync(sourcePath).mtimeMs > statSync(cachePath).mtimeMs
    : false

  if (!cacheExists || sourceNewer) {
    try {
      mkdirSync(THUMBS_DIR, { recursive: true })
      const sharp = (await import("sharp")).default
      await sharp(sourcePath)
        .resize(THUMB_W, THUMB_H, { fit: "cover", position: "top" })
        .webp({ quality: THUMB_QUALITY })
        .toFile(cachePath)
      logger.debug({ msg: "season_thumb_generated", folderId: id, title: decodedTitle, seasonNumber })
    } catch (err) {
      logger.error({ msg: "season_thumb_generate_failed", folderId: id, title: decodedTitle, seasonNumber, err: err instanceof Error ? err.message : String(err) })
      return new NextResponse(null, { status: 500 })
    }
  }

  const imageData = readFileSync(cachePath)
  return new NextResponse(imageData, {
    headers: {
      "Content-Type": "image/webp",
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  })
}
```

- [ ] **Step 3: Verify TypeScript compiles**

```bash
cd /mnt/user/projects/git/posterama && npx tsc --noEmit 2>&1 | head -20
```

Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add app/api/asset-folders/\[id\]/thumb/\[title\]/season/\[n\]/route.ts
git commit -m "feat: add GET /api/asset-folders/[id]/thumb/[title]/season/[n] route"
```

---

## Task 5: `PosterInfoDialog` component

**Skills:** `shadcn`, `tanstack-query`, `next-best-practices`

**Files:**
- Create: `components/poster-info-dialog.tsx`

- [ ] **Step 1: Load skills**

Read the following skills in full before proceeding:
- `.agents/skills/shadcn/SKILL.md`
- `.agents/skills/tanstack-query/SKILL.md`
- `.agents/skills/next-best-practices/SKILL.md`

- [ ] **Step 2: Create the component**

Create `components/poster-info-dialog.tsx`:

```tsx
"use client"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { ImageOff } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel"

type PosterInfoResponse = {
  dirTitle: string
  folderLabel: string
  folderPath: string
  match: {
    tmdbId: number
    mediaType: "movie" | "tv"
    matchSource: string | null
    matchedAt: number
  } | null
  media: {
    title: string
    originalTitle: string | null
    year: number | null
    overview: string | null
    tagline: string | null
    genres: { id: number; name: string }[]
    runtime: number | null
    voteAverage: number | null
    imdbId: string | null
    certification: string | null
    status: string | null
    originalLanguage: string | null
    numberOfSeasons: number | null
    numberOfEpisodes: number | null
    firstAirDate: string | null
    lastAirDate: string | null
    inProduction: boolean | null
    networks: { id: number; name: string }[]
  } | null
  seasons: { seasonNumber: number; hasPoster: boolean }[]
}

type PosterInfoDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  folderId: string
  dirTitle: string
  isMatched: boolean
  onMatchClick: () => void
}

function MetaRow({ label, value }: { label: string; value: React.ReactNode }) {
  if (value === null || value === undefined || value === "") return null
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </>
  )
}

export function PosterInfoDialog({
  open,
  onOpenChange,
  folderId,
  dirTitle,
  isMatched,
  onMatchClick,
}: PosterInfoDialogProps) {
  const encodedTitle = encodeURIComponent(dirTitle)
  const thumbUrl = `/api/asset-folders/${folderId}/thumb/${encodedTitle}`

  const { data, isLoading, isError } = useQuery<PosterInfoResponse>({
    queryKey: ["poster-info", folderId, dirTitle],
    queryFn: async () => {
      const res = await fetch(`/api/asset-folders/${folderId}/posters/${encodedTitle}/info`)
      if (!res.ok) throw new Error(`${res.status}`)
      return res.json() as Promise<PosterInfoResponse>
    },
    enabled: open,
  })

  const isMatchedResolved = data ? data.match !== null : isMatched
  const matchLabel = isMatchedResolved ? "Fix Match" : "Match"

  const missingSeasons = data?.seasons.filter((s) => !s.hasPoster) ?? []
  const hasSeasons = (data?.seasons.length ?? 0) > 0
  const presentCount = data?.seasons.filter((s) => s.hasPoster).length ?? 0
  const totalCount = data?.seasons.length ?? 0
  const allPresent = hasSeasons && missingSeasons.length === 0

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl flex flex-col max-h-[90vh] p-0 gap-0" showCloseButton>

        {/* Header */}
        <DialogHeader className="flex flex-row gap-4 items-start p-6 shrink-0">
          {/* Poster thumbnail */}
          <div className="w-24 h-36 shrink-0 overflow-hidden rounded-sm bg-muted flex items-center justify-center">
            <PosterImage src={thumbUrl} alt={dirTitle} />
          </div>

          {/* Title / badges / subtitle */}
          <div className="flex-1 min-w-0 pt-0.5">
            <div className="flex items-start gap-2">
              <DialogTitle className="flex-1 leading-snug">
                {data?.media?.title ?? data?.dirTitle ?? dirTitle}
                {data?.media?.year ? (
                  <span className="text-muted-foreground font-normal ml-1.5">
                    {data.media.year}
                  </span>
                ) : null}
              </DialogTitle>
              <div className="flex items-center gap-1 shrink-0">
                <Badge variant="outline">{data?.folderLabel ?? ""}</Badge>
                {data?.match?.mediaType && (
                  <Badge variant="secondary">
                    {data.match.mediaType === "tv" ? "TV" : "Movie"}
                  </Badge>
                )}
              </div>
            </div>
            <DialogDescription className="mt-0.5 truncate text-xs">
              {data ? `${data.folderPath}/${data.dirTitle}` : `…/${dirTitle}`}
            </DialogDescription>
          </div>
        </DialogHeader>

        <Separator className="shrink-0" />

        {/* Scrollable metadata body */}
        <div className="flex-1 overflow-y-auto min-h-0 p-6">
          {isLoading && (
            <div className="flex items-center justify-center py-12">
              <Spinner />
            </div>
          )}

          {isError && (
            <p className="text-sm text-muted-foreground text-center py-8">
              Failed to load info.
            </p>
          )}

          {data && !data.match && (
            <p className="text-sm text-muted-foreground mb-4">No TMDB match</p>
          )}

          {data?.media && (
            <>
              {/* Genre badges */}
              {data.media.genres.length > 0 && (
                <div className="flex flex-wrap gap-1 mb-4">
                  {data.media.genres.map((g) => (
                    <Badge key={g.id} variant="outline">{g.name}</Badge>
                  ))}
                </div>
              )}

              {/* Key/value grid */}
              <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs mb-4">
                <MetaRow label="Rating" value={data.media.voteAverage ? `${data.media.voteAverage.toFixed(1)} / 10` : null} />
                <MetaRow label="Runtime" value={data.media.runtime ? `${data.media.runtime} min` : null} />
                <MetaRow label="Status" value={data.media.status} />
                <MetaRow label="Language" value={data.media.originalLanguage} />
                <MetaRow label="Certification" value={data.media.certification} />
                <MetaRow label="IMDB" value={data.media.imdbId} />
                <MetaRow label="TMDB ID" value={data.match?.tmdbId} />
                <MetaRow label="Matched via" value={data.match?.matchSource} />
                {data.media.firstAirDate && (
                  <MetaRow label="First air" value={data.media.firstAirDate} />
                )}
                {data.media.lastAirDate && (
                  <MetaRow label="Last air" value={data.media.lastAirDate} />
                )}
                {data.media.inProduction !== null && (
                  <MetaRow label="In production" value={data.media.inProduction ? "Yes" : "No"} />
                )}
                {data.media.networks && data.media.networks.length > 0 && (
                  <MetaRow label="Networks" value={data.media.networks.map((n) => n.name).join(", ")} />
                )}
                {data.media.numberOfSeasons !== null && (
                  <MetaRow label="Seasons" value={`${data.media.numberOfSeasons} (${data.media.numberOfEpisodes} eps)`} />
                )}
              </dl>

              {/* Overview */}
              {data.media.overview && (
                <p className="text-xs leading-relaxed mb-2">{data.media.overview}</p>
              )}

              {/* Tagline */}
              {data.media.tagline && (
                <p className="text-xs text-muted-foreground italic">{data.media.tagline}</p>
              )}
            </>
          )}
        </div>

        {/* Season section — always visible (shrink-0), TV only */}
        {hasSeasons && (
          <>
            <Separator className="shrink-0" />
            <div className="shrink-0 p-6 pt-4">
              <div className="flex items-center justify-between mb-3">
                <p className="text-xs font-medium">Season Posters</p>
                {allPresent ? (
                  <span className="text-xs text-muted-foreground">
                    {presentCount} / {totalCount} seasons
                  </span>
                ) : (
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button variant="ghost" size="sm" className="h-6 text-xs px-2">
                        {presentCount} / {totalCount} seasons ▾
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto text-xs p-3">
                      <p className="font-medium mb-1">Missing:</p>
                      <p className="text-muted-foreground">
                        {missingSeasons.map((s) => `Season ${s.seasonNumber}`).join(" · ")}
                      </p>
                    </PopoverContent>
                  </Popover>
                )}
              </div>
              <Carousel opts={{ align: "start" }}>
                <CarouselContent className="-ml-2">
                  {data?.seasons.map((s) => (
                    <CarouselItem key={s.seasonNumber} className="pl-2 basis-1/5">
                      <div className="flex flex-col gap-1">
                        <div className="w-full aspect-[2/3] overflow-hidden rounded-sm bg-muted flex items-center justify-center">
                          {s.hasPoster ? (
                            <SeasonThumb
                              src={`/api/asset-folders/${folderId}/thumb/${encodedTitle}/season/${s.seasonNumber}`}
                            />
                          ) : (
                            <ImageOff className="size-4 text-muted-foreground" />
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground text-center">S{s.seasonNumber}</p>
                      </div>
                    </CarouselItem>
                  ))}
                </CarouselContent>
                <CarouselPrevious className="-left-3" />
                <CarouselNext className="-right-3" />
              </Carousel>
            </div>
          </>
        )}

        <Separator className="shrink-0" />

        {/* Footer */}
        <DialogFooter className="shrink-0 p-4">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={onMatchClick}>{matchLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PosterImage({ src, alt }: { src: string; alt: string }) {
  const [errored, setErrored] = React.useState(false)
  if (errored) {
    return <ImageOff className="size-5 text-muted-foreground" />
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      className="size-full object-cover"
      onError={() => setErrored(true)}
    />
  )
}

function SeasonThumb({ src }: { src: string }) {
  const [errored, setErrored] = React.useState(false)
  if (errored) {
    return <ImageOff className="size-4 text-muted-foreground" />
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      className="size-full object-cover"
      onError={() => setErrored(true)}
    />
  )
}
```

- [ ] **Step 3: Verify TypeScript compiles**

```bash
cd /mnt/user/projects/git/posterama && npx tsc --noEmit 2>&1 | head -20
```

Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add components/poster-info-dialog.tsx
git commit -m "feat: add PosterInfoDialog component"
```

---

## Task 6: Wire `PosterCard` and `PosterGrid`

**Skills:** none

**Files:**
- Modify: `components/poster-card.tsx`
- Modify: `components/poster-grid.tsx`

- [ ] **Step 1: Add `onInfoClick` to `PosterCard`**

In `components/poster-card.tsx`:

1. Add `Info` to the lucide-react import:
   ```ts
   import { ImageOff, Info, Library, Link, MoreHorizontal, Pencil, RefreshCw, Trash2, Unlink } from "lucide-react"
   ```

2. Add `onInfoClick?: () => void` to the `PosterCardProps` type.

3. Add `onInfoClick` to the destructured props.

4. Add the Info menu item at the **top** of `<DropdownMenuGroup>` (before "Edit Poster"):
   ```tsx
   {onInfoClick && (
     <DropdownMenuItem onSelect={onInfoClick}>
       <Info />
       Info
     </DropdownMenuItem>
   )}
   ```

- [ ] **Step 2: Wire `PosterGrid`**

In `components/poster-grid.tsx`:

1. Add import at the top (alongside other dialog imports):
   ```ts
   import { PosterInfoDialog } from "@/components/poster-info-dialog"
   ```

2. Add state alongside the existing dialog states (near line 106):
   ```ts
   const [infoDialogTitle, setInfoDialogTitle] = React.useState<string | null>(null)
   ```

3. Wire `onInfoClick` into the `<PosterCard>` render (alongside `onMatchClick`):
   ```tsx
   onInfoClick={() => setInfoDialogTitle(poster.dirTitle)}
   ```

4. Mount the dialog alongside the existing dialogs (after the `collectionMatchTitle` block):
   ```tsx
   {infoDialogTitle !== null && (
     <PosterInfoDialog
       open
       onOpenChange={(open) => { if (!open) setInfoDialogTitle(null) }}
       folderId={folderId}
       dirTitle={infoDialogTitle}
       isMatched={matches[infoDialogTitle] !== undefined}
       onMatchClick={() => setMatchDialogTitle(infoDialogTitle)}
     />
   )}
   ```

- [ ] **Step 3: Verify TypeScript compiles**

```bash
cd /mnt/user/projects/git/posterama && npx tsc --noEmit 2>&1 | head -20
```

Expected: no errors.

- [ ] **Step 4: Lint both files**

```bash
cd /mnt/user/projects/git/posterama && npx eslint components/poster-card.tsx components/poster-grid.tsx 2>&1
```

Expected: no errors.

- [ ] **Step 5: End-to-end smoke test**

Start the dev server. Open an asset folder. Click the `…` menu on any poster card. Verify "Info" appears at the top. Click it — the dialog opens, shows a spinner, then loads the poster + metadata. For a TV show, verify the season carousel appears. Verify Close and Match/Fix Match buttons work.

- [ ] **Step 6: Commit**

```bash
git add components/poster-card.tsx components/poster-grid.tsx
git commit -m "feat: wire PosterInfoDialog into PosterCard and PosterGrid"
```
