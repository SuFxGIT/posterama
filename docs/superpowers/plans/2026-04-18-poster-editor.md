# Poster Editor Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Poster Editor modal that lets users browse TMDB images, upload custom images, composite a preview with ImageMagick, and save the result to disk as `poster.png`.

**Architecture:** New `lib/poster-composite.ts` module handles all ImageMagick logic. Seven new API routes handle TMDB proxying, upload, preview generation, preview serving, and save. A new `components/poster-editor-dialog.tsx` component contains all UI. The grid wires it up via `editPosterTitle` state.

**Tech Stack:** Next.js 16 App Router, ImageMagick 6 (`convert` CLI via `execFile`), react-dropzone, shadcn/ui (Tabs component), TanStack Query v5, Zod, nanoid, better-sqlite3 (Drizzle), Sharp (thumb cache bust).

**Spec:** `docs/superpowers/specs/2026-04-18-poster-editor-design.md`

---

## File Map

| File | Action |
|------|--------|
| `Dockerfile.dev` | Modify — add `imagemagick` apt install |
| `Dockerfile` | Modify — add `imagemagick` apt install (deps + runner stages) |
| `lib/constants.ts` | Modify — add `TMDB_IMAGE_BASE`, `TMDB_THUMB_BASE`, `PREVIEW_FILE_PREFIX`, `UPLOAD_FILE_PREFIX` |
| `lib/poster-composite.ts` | **Create** — ImageMagick composite logic, `ImageSource` union, `CompositeParams` type |
| `app/api/tmdb/images/route.ts` | **Create** — TMDB images proxy (`GET`) |
| `app/api/asset-folders/[id]/editor/upload/route.ts` | **Create** — accept multipart upload, save `_upload_*` temp |
| `app/api/asset-folders/[id]/editor/preview/route.ts` | **Create** — generate preview via `posterComposite`, return `previewKey` |
| `app/api/asset-folders/[id]/editor/preview/[key]/route.ts` | **Create** — serve `_preview_*.png` by key |
| `app/api/asset-folders/[id]/editor/save/route.ts` | **Create** — copy preview → poster on disk, bust thumb cache |
| `components/poster-editor-dialog.tsx` | **Create** — full editor modal with react-dropzone upload card |
| `components/poster-card.tsx` | Modify — remove `disabled` from "Edit Poster" menu item |
| `components/poster-grid.tsx` | Modify — add `editPosterTitle` state + editor dialog |
| `components/ui/tabs.tsx` | **Install** via shadcn CLI |

---

## Task 1: Install dependencies + Dockerfiles

**Skills:** `docker-expert`

**Files:**
- Modify: `Dockerfile.dev`
- Modify: `Dockerfile`
- Modify: `package.json` (react-dropzone)

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:docker-expert`

- [ ] **Step 2: Install react-dropzone**

  ```bash
  npm install react-dropzone
  ```

  Verify `package.json` now contains `"react-dropzone": "..."` in dependencies.

- [ ] **Step 3: Install shadcn Tabs component**

  ```bash
  npx shadcn@latest add tabs
  ```

  Verify `components/ui/tabs.tsx` now exists.

- [ ] **Step 4: Add ImageMagick to Dockerfile.dev**

  In `Dockerfile.dev`, insert the `apt-get` RUN before the first `COPY` instruction:

  ```dockerfile
  FROM node:24-slim

  WORKDIR /app

  ENV NEXT_TELEMETRY_DISABLED=1

  RUN apt-get update && apt-get install -y --no-install-recommends imagemagick && rm -rf /var/lib/apt/lists/*

  COPY package*.json ./
  RUN --mount=type=cache,target=/root/.npm \
      npm install

  COPY . .

  EXPOSE 5174

  CMD ["sh", "-c", "npm install && npm run dev"]
  ```

- [ ] **Step 5: Add ImageMagick to production Dockerfile**

  The production `Dockerfile` has three stages. ImageMagick must be installed in:
  - **`builder`** stage — needed during `next build` if any server code is executed at build time
  - **`runner`** stage — needed at runtime when `convert` is called

  All new routes use `export const dynamic = "force-dynamic"` so `next build` never executes them. Only the **`runner`** stage needs ImageMagick (where the app executes at request time).

  In `Dockerfile`, add the apt install **only in the `runner` stage** (after `WORKDIR /app`, before `RUN groupadd`):

  ```dockerfile
  # In the runner stage only (after WORKDIR /app, before RUN groupadd):
  RUN apt-get update && apt-get install -y --no-install-recommends imagemagick && rm -rf /var/lib/apt/lists/*
  ```

  Do NOT add it to `deps` or `builder` — they don't execute route handlers.

- [ ] **Step 6: Verify `convert` available**

  In the dev Docker environment, run:
  ```bash
  docker exec <container> convert --version
  ```
  Expected: `Version: ImageMagick 6.x.x ...`

  (Skip if not in Docker — verify via `which convert` in the shell that runs the app.)

- [ ] **Step 7: Commit**

  ```bash
  git add Dockerfile Dockerfile.dev package.json package-lock.json components/ui/tabs.tsx
  git commit -m "chore: add imagemagick, react-dropzone, shadcn tabs"
  ```

---

## Task 2: Constants + poster-composite.ts

**Skills:** `imagemagick`

**Files:**
- Modify: `lib/constants.ts`
- Create: `lib/poster-composite.ts`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:imagemagick`

- [ ] **Step 2: Add constants**

  Open `lib/constants.ts`. The file currently contains:
  ```ts
  export const ASSETS_ROOT = process.env.ASSETS_PATH ?? "/assets"
  export const THUMBS_DIR = process.env.THUMBS_PATH ?? "/config/thumbs"
  export const TMDB_POSTER_BASE = "https://image.tmdb.org/t/p/w92"
  export const TRASH_DIR = process.env.TRASH_PATH ?? "/config/trash"
  ```

  Append these four new constants at the end:
  ```ts
  export const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/original"
  export const TMDB_THUMB_BASE = "https://image.tmdb.org/t/p/w185"
  export const PREVIEW_FILE_PREFIX = "_preview_"
  export const UPLOAD_FILE_PREFIX = "_upload_"
  ```

- [ ] **Step 3: Create lib/poster-composite.ts**

  ```ts
  // lib/poster-composite.ts — server-only
  import { execFile as execFileCb } from "child_process"
  import { promisify } from "util"
  import { mkdtempSync, rmSync, writeFileSync } from "fs"
  import { join, sep } from "path"
  import { THUMBS_DIR, TMDB_IMAGE_BASE, UPLOAD_FILE_PREFIX } from "@/lib/constants"
  import { logger } from "@/lib/logger"

  const execFile = promisify(execFileCb)

  export type ImageSource =
    | { kind: "tmdb"; path: string }   // TMDB path e.g. "/abc.jpg" — downloaded from CDN
    | { kind: "local"; key: string }   // _upload_ key already saved in THUMBS_DIR

  export type CompositeParams = {
    image: ImageSource
    logo?: ImageSource
    outPath: string
  }

  async function downloadTo(url: string, dest: string): Promise<void> {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`)
    const buf = Buffer.from(await res.arrayBuffer())
    writeFileSync(dest, buf)
  }

  function validateLocalKey(key: string): string {
    if (!key.startsWith(UPLOAD_FILE_PREFIX)) {
      throw new Error(`Invalid upload key: must start with ${UPLOAD_FILE_PREFIX}`)
    }
    if (key.includes("/") || key.includes("\\") || key.includes("..")) {
      throw new Error("Invalid upload key: path traversal detected")
    }
    const resolved = join(THUMBS_DIR, key)
    if (!resolved.startsWith(THUMBS_DIR + sep)) {
      throw new Error("Invalid upload key: escapes THUMBS_DIR")
    }
    return resolved
  }

  export async function posterComposite(params: CompositeParams): Promise<void> {
    const { image, logo, outPath } = params
    const tempDir = mkdtempSync(join(THUMBS_DIR, "composite-"))

    try {
      // Resolve base image
      let basePath: string
      if (image.kind === "tmdb") {
        basePath = join(tempDir, "base.jpg")
        await downloadTo(TMDB_IMAGE_BASE + image.path, basePath)
      } else {
        basePath = validateLocalKey(image.key)
      }

      // Resolve logo (optional)
      let logoPath: string | undefined
      if (logo) {
        if (logo.kind === "tmdb") {
          logoPath = join(tempDir, "logo.png")
          await downloadTo(TMDB_IMAGE_BASE + logo.path, logoPath)
        } else {
          logoPath = validateLocalKey(logo.key)
        }
      }

      // Build ImageMagick args — each token is a separate array element (no shell injection)
      const args: string[] = [
        basePath,
        "-resize", "1000x1500^",
        "-gravity", "Center",
        "-extent", "1000x1500",
        "+repage",
        ...(logoPath ? [
          "(",
          logoPath,
          "-resize", "700x300",
          ")",
          "-gravity", "Center",
          "-composite",
        ] : []),
        "-quality", "95",
        "-strip",
        outPath,
      ]

      await execFile("convert", args)
      logger.debug({ msg: "poster_composite_ok", outPath })
    } catch (err) {
      logger.error({ msg: "poster_composite_failed", outPath, err: err instanceof Error ? err.message : String(err) })
      try { rmSync(tempDir, { recursive: true, force: true }) } catch (e) {
        logger.warn({ msg: "poster_composite_tempdir_cleanup_failed", tempDir, err: String(e) })
      }
      throw err
    }

    try {
      rmSync(tempDir, { recursive: true, force: true })
    } catch (e) {
      logger.warn({ msg: "poster_composite_tempdir_cleanup_failed", tempDir, err: String(e) })
    }
  }
  ```

- [ ] **Step 4: Typecheck**

  ```bash
  npm run typecheck 2>&1 | head -30
  ```
  Expected: no errors in `lib/constants.ts` or `lib/poster-composite.ts`.

- [ ] **Step 5: Commit**

  ```bash
  git add lib/constants.ts lib/poster-composite.ts
  git commit -m "feat: add constants + posterComposite (ImageMagick wrapper)"
  ```

---

## Task 3: API routes — TMDB images proxy + upload

**Skills:** `next-best-practices`

**Files:**
- Create: `app/api/tmdb/images/route.ts`
- Create: `app/api/asset-folders/[id]/editor/upload/route.ts`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:next-best-practices`

- [ ] **Step 2: Create TMDB images proxy route**

  ```ts
  // app/api/tmdb/images/route.ts
  export const dynamic = "force-dynamic"
  import { NextResponse } from "next/server"
  import { getSettings } from "@/lib/db"

  type TmdbImage = {
    filePath: string
    isoLang: string | null
    aspectRatio: number
    width: number
    height: number
    voteAverage: number
    fileType?: string
  }

  function mapImage(r: Record<string, unknown>): TmdbImage {
    return {
      filePath: r.file_path as string,
      isoLang: (r.iso_639_1 as string | null) ?? null,
      aspectRatio: r.aspect_ratio as number,
      width: r.width as number,
      height: r.height as number,
      voteAverage: r.vote_average as number,
      fileType: r.file_type as string | undefined,
    }
  }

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

    const url = `https://api.themoviedb.org/3/${mediaType}/${tmdbIdNum}/images?include_image_language=en,null&api_key=${apiKey}`
    const res = await fetch(url)
    if (!res.ok) {
      return NextResponse.json({ error: "TMDB upstream error" }, { status: res.status })
    }

    const data = await res.json() as {
      posters?: Record<string, unknown>[]
      backdrops?: Record<string, unknown>[]
      logos?: Record<string, unknown>[]
    }

    return NextResponse.json({
      posters: (data.posters ?? []).map(mapImage),
      backdrops: (data.backdrops ?? []).map(mapImage),
      logos: (data.logos ?? []).map(mapImage),
    })
  }
  ```

- [ ] **Step 3: Create upload route**

  Create directory `app/api/asset-folders/[id]/editor/` and file `upload/route.ts`:

  ```ts
  // app/api/asset-folders/[id]/editor/upload/route.ts
  export const dynamic = "force-dynamic"
  import { NextResponse } from "next/server"
  import { writeFileSync } from "fs"
  import { join } from "path"
  import { nanoid } from "nanoid"
  import { getAssetFolderById } from "@/lib/db"
  import { THUMBS_DIR, UPLOAD_FILE_PREFIX } from "@/lib/constants"
  import { logger } from "@/lib/logger"

  const ALLOWED_MIMES: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
  }
  const MAX_BYTES = 20 * 1024 * 1024 // 20 MB

  export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
  ) {
    const { id } = await params

    const folder = getAssetFolderById(id)
    if (!folder) return new NextResponse(null, { status: 404 })

    let formData: FormData
    try {
      formData = await request.formData()
    } catch {
      return NextResponse.json({ error: "Invalid multipart body" }, { status: 400 })
    }

    const file = formData.get("file")
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "file field is required" }, { status: 400 })
    }

    const ext = ALLOWED_MIMES[file.type]
    if (!ext) {
      return NextResponse.json({ error: "Unsupported file type" }, { status: 400 })
    }

    const bytes = await file.arrayBuffer()
    if (bytes.byteLength > MAX_BYTES) {
      return NextResponse.json({ error: "File too large (max 20 MB)" }, { status: 413 })
    }

    const uploadKey = `${UPLOAD_FILE_PREFIX}${nanoid(10)}.${ext}`
    const destPath = join(THUMBS_DIR, uploadKey)

    try {
      writeFileSync(destPath, Buffer.from(bytes))
      logger.debug({ msg: "upload_saved", folderId: id, uploadKey })
    } catch (err) {
      logger.error({ msg: "upload_write_failed", folderId: id, err: err instanceof Error ? err.message : String(err) })
      return new NextResponse(null, { status: 500 })
    }

    return NextResponse.json({ uploadKey })
  }
  ```

- [ ] **Step 4: Typecheck**

  ```bash
  npm run typecheck 2>&1 | head -30
  ```
  Expected: no errors in the two new routes.

- [ ] **Step 5: Commit**

  ```bash
  git add app/api/tmdb/images/route.ts app/api/asset-folders/[id]/editor/upload/route.ts
  git commit -m "feat: TMDB images proxy + upload route"
  ```

---

## Task 4: API routes — preview (generate + serve) + save

**Skills:** `next-best-practices`

**Files:**
- Create: `app/api/asset-folders/[id]/editor/preview/route.ts`
- Create: `app/api/asset-folders/[id]/editor/preview/[key]/route.ts`
- Create: `app/api/asset-folders/[id]/editor/save/route.ts`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:next-best-practices`

- [ ] **Step 2: Create preview-generate route**

  ```ts
  // app/api/asset-folders/[id]/editor/preview/route.ts
  export const dynamic = "force-dynamic"
  import { NextResponse } from "next/server"
  import { join } from "path"
  import { z } from "zod"
  import { nanoid } from "nanoid"
  import { getAssetFolderById } from "@/lib/db"
  import { THUMBS_DIR, PREVIEW_FILE_PREFIX, UPLOAD_FILE_PREFIX } from "@/lib/constants"
  import { posterComposite, type ImageSource } from "@/lib/poster-composite"
  import { logger } from "@/lib/logger"

  const imageSourceSchema = z.discriminatedUnion("source", [
    z.object({
      source: z.literal("tmdb"),
      path: z.string().startsWith("/"),
    }),
    z.object({
      source: z.literal("upload"),
      uploadKey: z.string()
        .startsWith(UPLOAD_FILE_PREFIX)
        .refine((k) => !k.includes("/") && !k.includes("\\"), "No separators allowed"),
    }),
  ])

  const bodySchema = z.object({
    image: imageSourceSchema,
    logo: imageSourceSchema.optional(),
  })

  function toImageSource(s: z.infer<typeof imageSourceSchema>): ImageSource {
    if (s.source === "tmdb") return { kind: "tmdb", path: s.path }
    return { kind: "local", key: s.uploadKey }
  }

  export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
  ) {
    const { id } = await params

    const folder = getAssetFolderById(id)
    if (!folder) return new NextResponse(null, { status: 404 })

    const parsed = bodySchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }
    const { image, logo } = parsed.data

    const previewKey = PREVIEW_FILE_PREFIX + nanoid(10)
    const outPath = join(THUMBS_DIR, previewKey + ".png")

    try {
      await posterComposite({
        image: toImageSource(image),
        logo: logo ? toImageSource(logo) : undefined,
        outPath,
      })
    } catch (err) {
      logger.error({ msg: "preview_generate_failed", folderId: id, err: err instanceof Error ? err.message : String(err) })
      return NextResponse.json({ error: "Preview generation failed" }, { status: 500 })
    }

    return NextResponse.json({ previewKey })
  }
  ```

- [ ] **Step 3: Create preview-serve route**

  ```ts
  // app/api/asset-folders/[id]/editor/preview/[key]/route.ts
  export const dynamic = "force-dynamic"
  import { NextResponse } from "next/server"
  import { existsSync, readFileSync } from "fs"
  import { join, sep } from "path"
  import { THUMBS_DIR, PREVIEW_FILE_PREFIX } from "@/lib/constants"

  export async function GET(
    _request: Request,
    { params }: { params: Promise<{ id: string; key: string }> }
  ) {
    const { key } = await params

    if (!key.startsWith(PREVIEW_FILE_PREFIX)) {
      return new NextResponse(null, { status: 400 })
    }
    if (key.includes("/") || key.includes("\\")) {
      return new NextResponse(null, { status: 400 })
    }

    const filePath = join(THUMBS_DIR, key + ".png")
    if (!filePath.startsWith(THUMBS_DIR + sep)) {
      return new NextResponse(null, { status: 403 })
    }
    if (!existsSync(filePath)) {
      return new NextResponse(null, { status: 404 })
    }

    const data = readFileSync(filePath)
    return new NextResponse(data, {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "no-store",
      },
    })
  }
  ```

- [ ] **Step 4: Create save route**

  ```ts
  // app/api/asset-folders/[id]/editor/save/route.ts
  export const dynamic = "force-dynamic"
  import { NextResponse } from "next/server"
  import { copyFileSync, existsSync, unlinkSync } from "fs"
  import { join, sep } from "path"
  import { z } from "zod"
  import { getAssetFolderById } from "@/lib/db"
  import { THUMBS_DIR, PREVIEW_FILE_PREFIX } from "@/lib/constants"
  import { POSTER_FILENAMES } from "@/lib/posters"
  import { sanitizeTitlePath } from "@/lib/api-utils"
  import { thumbCachePath } from "@/lib/thumbnails"
  import { logger } from "@/lib/logger"

  const bodySchema = z.object({
    previewKey: z.string()
      .startsWith(PREVIEW_FILE_PREFIX)
      .refine((k) => !k.includes("/") && !k.includes("\\"), "No separators allowed"),
    title: z.string().min(1),
  })

  export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
  ) {
    const { id } = await params

    const parsed = bodySchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 })
    }
    const { previewKey, title } = parsed.data

    const previewPath = join(THUMBS_DIR, previewKey + ".png")
    if (!previewPath.startsWith(THUMBS_DIR + sep)) {
      return new NextResponse(null, { status: 403 })
    }
    if (!existsSync(previewPath)) {
      return new NextResponse(null, { status: 404 })
    }

    const folder = getAssetFolderById(id)
    if (!folder) return new NextResponse(null, { status: 404 })

    // Pass the raw title directly — sanitizeTitlePath decodes internally (same pattern as DELETE /posters/[title])
    const sanitized = sanitizeTitlePath(title, folder.path)
    if (!sanitized.ok) return new NextResponse(null, { status: sanitized.status })
    const { decodedTitle, titleDir } = sanitized

    const posterFilename =
      POSTER_FILENAMES.find((name) => existsSync(join(titleDir, name))) ?? "poster.png"
    const posterDest = join(titleDir, posterFilename)

    try {
      copyFileSync(previewPath, posterDest)
      logger.info({ msg: "poster_saved", folderId: id, title: decodedTitle, dest: posterDest })
    } catch (err) {
      logger.error({ msg: "poster_save_failed", folderId: id, title: decodedTitle, err: err instanceof Error ? err.message : String(err) })
      return new NextResponse(null, { status: 500 })
    }

    try {
      unlinkSync(previewPath)
    } catch (err) {
      logger.warn({ msg: "preview_cleanup_failed", previewPath, err: String(err) })
    }

    const cachePath = thumbCachePath(id, decodedTitle)
    try {
      if (existsSync(cachePath)) unlinkSync(cachePath)
    } catch (err) {
      logger.warn({ msg: "thumb_cache_bust_failed", cachePath, err: String(err) })
    }

    return NextResponse.json({ ok: true })
  }
  ```

- [ ] **Step 5: Typecheck**

  ```bash
  npm run typecheck 2>&1 | head -30
  ```
  Expected: no errors in the three new routes.

- [ ] **Step 6: Commit**

  ```bash
  git add app/api/asset-folders/[id]/editor/
  git commit -m "feat: preview generate/serve + save routes"
  ```

---

## Task 5: Poster editor dialog

**Skills:** `shadcn`, `tanstack-query`, `next-best-practices`, `frontend-design`

**Files:**
- Create: `components/poster-editor-dialog.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:shadcn`
  - `superpowers:tanstack-query`
  - `superpowers:next-best-practices`
  - `superpowers:frontend-design`

- [ ] **Step 2: Read reference files**

  Read `components/poster-info-dialog.tsx` in full — this is the closest existing analog (same info endpoint, same Dialog structure, same `useQuery` pattern). Mirror its imports, class names, `Badge` + `DialogTitle` layout, `Skeleton` loading pattern.

  Read `components/ui/spinner.tsx` to confirm the `data-icon` attribute pattern.

  Read `components/ui/empty.tsx` to confirm the `<Empty>` component import path and usage.

- [ ] **Step 3: Create poster-editor-dialog.tsx**

  The component is large — write it in full. Key patterns to follow (copied from `poster-info-dialog.tsx`):
  - `"use client"` at top
  - `import * as React from "react"`
  - Named export: `export function PosterEditorDialog(...)`
  - `useQuery` typed with response shape, `enabled: open`, `staleTime: Infinity`
  - `useMutation` with `onMutate`/`onSuccess`/`onError` callbacks
  - `Badge` inside `<div className="flex items-start gap-2">` with `DialogTitle` (not direct child of `DialogHeader`)
  - `<Spinner />` with `data-icon="inline-start"` inside buttons when pending
  - `<Skeleton>` for loading states
  - `<Empty>` for empty states (import from `@/components/ui/empty`)
  - Plain `<img>` tags for TMDB thumbnails (external CDN — not in next.config.mjs remotes)

  **Component props:**
  ```ts
  type PosterEditorDialogProps = {
    open: boolean
    onOpenChange: (open: boolean) => void
    folderId: string
    dirTitle: string
    thumbUrl: string       // current poster — shown as initial preview
    onSaved: () => void    // called after successful save
  }
  ```

  **Internal types:**
  ```ts
  type EditorPhase = "idle" | "ready" | "generating" | "previewed" | "saving"

  type SelectedImage =
    | { source: "tmdb"; path: string }
    | { source: "upload"; uploadKey: string; blobUrl: string }

  type TmdbImage = {
    filePath: string
    isoLang: string | null
    aspectRatio: number
    width: number
    height: number
    voteAverage: number
    fileType?: string
  }

  type TmdbImagesResponse = {
    posters: TmdbImage[]
    backdrops: TmdbImage[]
    logos: TmdbImage[]
  }
  ```

  Copy `PosterInfoResponse` type from `poster-info-dialog.tsx` (or import it if it becomes exported — for now copy it locally to keep the component self-contained).

  **State:**
  ```ts
  const [selectedImage, setSelectedImage] = React.useState<SelectedImage | null>(null)
  const [selectedLogo, setSelectedLogo] = React.useState<SelectedImage | null>(null)
  const [uploadingImage, setUploadingImage] = React.useState(false)
  const [uploadingLogo, setUploadingLogo] = React.useState(false)
  const [activeTab, setActiveTab] = React.useState<"images" | "logos">("images")
  const [imageTypeFilter, setImageTypeFilter] = React.useState<"posters" | "backdrops">("posters")
  const [textlessFilter, setTextlessFilter] = React.useState(true)
  const [phase, setPhase] = React.useState<EditorPhase>("idle")
  const [previewKey, setPreviewKey] = React.useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null)
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null)
  ```

  **Blob URL cleanup effects:**
  ```ts
  // When selectedImage changes away from an upload, revoke old blobUrl
  React.useEffect(() => {
    return () => {
      if (selectedImage?.source === "upload") {
        URL.revokeObjectURL(selectedImage.blobUrl)
      }
    }
  }, [selectedImage])

  React.useEffect(() => {
    return () => {
      if (selectedLogo?.source === "upload") {
        URL.revokeObjectURL(selectedLogo.blobUrl)
      }
    }
  }, [selectedLogo])

  // Phase reset when image selection changes
  React.useEffect(() => {
    if (phase === "previewed") {
      setPhase("ready")
      setPreviewKey(null)
      setPreviewUrl(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedImage])
  ```

  **Data fetching:**
  ```ts
  const encodedTitle = encodeURIComponent(dirTitle)

  const { data: info } = useQuery<PosterInfoResponse>({
    queryKey: ["poster-info", folderId, dirTitle],
    queryFn: async () => {
      const res = await fetch(`/api/asset-folders/${folderId}/posters/${encodedTitle}/info`)
      if (!res.ok) throw new Error(`${res.status}`)
      return res.json() as Promise<PosterInfoResponse>
    },
    enabled: open,
    staleTime: Infinity,
  })

  const tmdbId = info?.match?.tmdbId ?? null
  const mediaType = info?.match?.mediaType ?? null

  const { data: images, isLoading: imagesLoading } = useQuery<TmdbImagesResponse>({
    queryKey: ["tmdb-images", tmdbId, mediaType],
    queryFn: async () => {
      const res = await fetch(`/api/tmdb/images?tmdbId=${tmdbId}&mediaType=${mediaType}`)
      if (!res.ok) throw new Error(`${res.status}`)
      return res.json() as Promise<TmdbImagesResponse>
    },
    enabled: open && tmdbId !== null && mediaType !== null,
    staleTime: 30 * 60 * 1000, // 30 min — TMDB image lists don't change often
  })
  ```

  **Mutations:**
  ```ts
  const previewMutation = useMutation({
    mutationFn: () => {
      const image = selectedImage!.source === "tmdb"
        ? { source: "tmdb" as const, path: (selectedImage as { source: "tmdb"; path: string }).path }
        : { source: "upload" as const, uploadKey: (selectedImage as { source: "upload"; uploadKey: string; blobUrl: string }).uploadKey }
      const logo = selectedLogo
        ? (selectedLogo.source === "tmdb"
            ? { source: "tmdb" as const, path: (selectedLogo as { source: "tmdb"; path: string }).path }
            : { source: "upload" as const, uploadKey: (selectedLogo as { source: "upload"; uploadKey: string; blobUrl: string }).uploadKey })
        : undefined
      return fetch(`/api/asset-folders/${folderId}/editor/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image, logo }),
      }).then(async (r) => {
        if (!r.ok) throw new Error(`${r.status}`)
        return r.json() as Promise<{ previewKey: string }>
      })
    },
    onMutate: () => { setPhase("generating"); setErrorMessage(null) },
    onSuccess: ({ previewKey: key }) => {
      setPreviewKey(key)
      setPreviewUrl(`/api/asset-folders/${folderId}/editor/preview/${key}`)
      setPhase("previewed")
    },
    onError: () => {
      setPhase("ready")
      setErrorMessage("Preview generation failed — check logs")
    },
  })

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
    onSuccess: () => { onSaved(); onOpenChange(false) },
    onError: () => {
      setPhase("previewed")
      setErrorMessage("Save failed — please try again")
    },
  })
  ```

  **Upload handler (used by both tabs' upload cards):**
  ```ts
  async function handleUpload(
    file: File,
    tab: "images" | "logos"
  ) {
    const blobUrl = URL.createObjectURL(file)
    if (tab === "images") setUploadingImage(true)
    else setUploadingLogo(true)

    try {
      const formData = new FormData()
      formData.append("file", file)
      const res = await fetch(`/api/asset-folders/${folderId}/editor/upload`, {
        method: "POST",
        body: formData,
      })
      if (!res.ok) {
        URL.revokeObjectURL(blobUrl)
        setErrorMessage("Upload failed")
        return
      }
      const { uploadKey } = await res.json() as { uploadKey: string }

      // Revoke previous blobUrl if replacing an upload
      if (tab === "images") {
        if (selectedImage?.source === "upload") URL.revokeObjectURL(selectedImage.blobUrl)
        setSelectedImage({ source: "upload", uploadKey, blobUrl })
      } else {
        if (selectedLogo?.source === "upload") URL.revokeObjectURL(selectedLogo.blobUrl)
        setSelectedLogo({ source: "upload", uploadKey, blobUrl })
      }
    } finally {
      if (tab === "images") setUploadingImage(false)
      else setUploadingLogo(false)
    }
  }
  ```

  **UploadCard component** (define BEFORE `PosterEditorDialog` at module level — NOT inside the component, to avoid React remount on every render):

  ```tsx
  type UploadCardProps = {
    tab: "images" | "logos"
    isUploading: boolean
    selected: SelectedImage | null
    onUpload: (file: File) => void
  }

  function UploadCard({ tab, isUploading, selected, onUpload }: UploadCardProps) {
    const hasUpload = selected?.source === "upload"

    const { getRootProps, getInputProps, isDragActive } = useDropzone({
      accept: {
        "image/jpeg": [".jpg", ".jpeg"],
        "image/png": [".png"],
        "image/webp": [".webp"],
      },
      maxSize: 20 * 1024 * 1024,
      multiple: false,
      onDrop: (acceptedFiles) => {
        const file = acceptedFiles[0]
        if (file) onUpload(file)
      },
    })

    if (hasUpload && selected?.source === "upload") {
      return (
        <button
          {...getRootProps()}
          className={cn(
            "aspect-[2/3] rounded overflow-hidden ring-2 ring-primary",
            "cursor-pointer"
          )}
        >
          <input {...getInputProps()} />
          <img
            src={selected.blobUrl}
            className="w-full h-full object-cover"
            alt="Uploaded image"
          />
        </button>
      )
    }

    return (
      <Card
        className={cn(
          "aspect-[2/3] cursor-pointer border-dashed transition-colors",
          isDragActive
            ? "border-primary bg-accent"
            : "hover:border-primary hover:bg-accent"
        )}
        {...getRootProps()}
      >
        <input {...getInputProps()} />
        <CardContent className="h-full flex flex-col items-center justify-center gap-1.5 p-2">
          {isUploading ? (
            <Spinner />
          ) : (
            <Upload className="text-muted-foreground size-5" />
          )}
          <span className="text-xs text-muted-foreground text-center leading-tight">
            {isDragActive ? "Drop here" : isUploading ? "Uploading…" : "Upload • Drag or click"}
          </span>
        </CardContent>
      </Card>
    )
  }
  ```

  In the JSX grid, use `UploadCard` with explicit props:
  ```tsx
  <UploadCard
    tab="images"
    isUploading={uploadingImage}
    selected={selectedImage}
    onUpload={(file) => void handleUpload(file, "images")}
  />
  ```
  And for logos tab:
  ```tsx
  <UploadCard
    tab="logos"
    isUploading={uploadingLogo}
    selected={selectedLogo}
    onUpload={(file) => void handleUpload(file, "logos")}
  />
  ```

  Note: `handleUpload` remains defined inside `PosterEditorDialog` (it closes over state setters — that's fine; only the component definition must be outside).

  **Filtered image arrays:**
  ```ts
  const filteredImages = React.useMemo(() => {
    const base = imageTypeFilter === "posters"
      ? (images?.posters ?? [])
      : (images?.backdrops ?? [])
    return textlessFilter ? base.filter((i) => i.isoLang === null) : base
  }, [images, imageTypeFilter, textlessFilter])

  const filteredLogos = React.useMemo(() => {
    const base = (images?.logos ?? []).filter((i) => i.fileType !== ".svg")
    return textlessFilter ? base.filter((i) => i.isoLang === null) : base
  }, [images, textlessFilter])
  ```

  **Phase transition for idle → ready:**
  ```ts
  // Set phase to ready whenever a valid image is selected while idle
  React.useEffect(() => {
    if (selectedImage !== null && phase === "idle") {
      setPhase("ready")
    }
  }, [selectedImage, phase])
  ```

  **Layout — match the spec structure:**
  ```tsx
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-4xl h-[85vh] flex flex-col p-0 gap-0">
      <DialogHeader className="p-4 sm:p-5 shrink-0">
        <div className="flex items-start gap-2">
          <DialogTitle className="flex-1 leading-snug text-balance">
            {info?.media?.title ?? dirTitle}
            {info?.media?.year && (
              <span className="text-muted-foreground font-normal ml-1.5">
                {info.media.year}
              </span>
            )}
          </DialogTitle>
          {info?.match?.mediaType && (
            <Badge variant="secondary">
              {info.match.mediaType === "tv" ? "TV" : "Movie"}
            </Badge>
          )}
        </div>
        <DialogDescription className="mt-0.5 truncate text-xs">
          {info ? `${info.folderPath}/${info.dirTitle}` : `…/${dirTitle}`}
        </DialogDescription>
      </DialogHeader>

      <Separator className="shrink-0" />

      <div className="flex gap-4 flex-1 overflow-hidden p-4 sm:p-5">
        {/* Left column — image browser */}
        <div className="flex flex-col gap-3 w-[55%] min-w-0">
          <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as "images" | "logos")}>
            <TabsList>
              <TabsTrigger value="images">Images</TabsTrigger>
              <TabsTrigger value="logos">Logos</TabsTrigger>
            </TabsList>
          </Tabs>

          {/* Filters */}
          <div className="flex items-center gap-2 shrink-0">
            {activeTab === "images" && (
              <ToggleGroup
                type="single"
                value={imageTypeFilter}
                onValueChange={(v) => { if (v) setImageTypeFilter(v as "posters" | "backdrops") }}
              >
                <ToggleGroupItem value="posters" size="sm">Posters</ToggleGroupItem>
                <ToggleGroupItem value="backdrops" size="sm">Backdrops</ToggleGroupItem>
              </ToggleGroup>
            )}
            <Toggle
              pressed={textlessFilter}
              onPressedChange={setTextlessFilter}
              size="sm"
            >
              Textless
            </Toggle>
          </div>

          {/* Scrollable grid */}
          <div className="flex-1 overflow-y-auto">
            {imagesLoading ? (
              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: 9 }).map((_, i) => (
                  <Skeleton key={i} className="aspect-[2/3] rounded" />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {/* Upload card — always slot [0], props depend on active tab */}
                {activeTab === "images" ? (
                  <UploadCard
                    tab="images"
                    isUploading={uploadingImage}
                    selected={selectedImage}
                    onUpload={(file) => void handleUpload(file, "images")}
                  />
                ) : (
                  <UploadCard
                    tab="logos"
                    isUploading={uploadingLogo}
                    selected={selectedLogo}
                    onUpload={(file) => void handleUpload(file, "logos")}
                  />
                )}

                {/* TMDB thumbnails */}
                {activeTab === "images" ? (
                  filteredImages.length === 0 && tmdbId !== null ? (
                    <div className="col-span-2">
                      <Empty>
                        {textlessFilter
                          ? "No textless results — try disabling the Textless filter"
                          : "No images available"}
                      </Empty>
                    </div>
                  ) : (
                    filteredImages.map((img) => (
                      <button
                        key={img.filePath}
                        onClick={() => setSelectedImage({ source: "tmdb", path: img.filePath })}
                        className={cn(
                          "aspect-[2/3] rounded overflow-hidden ring-2 transition-all",
                          selectedImage?.source === "tmdb" && selectedImage.path === img.filePath
                            ? "ring-primary"
                            : "ring-transparent hover:ring-muted-foreground"
                        )}
                      >
                        <img
                          src={`${TMDB_THUMB_BASE}${img.filePath}`}
                          className="w-full h-full object-cover"
                          alt=""
                          loading="lazy"
                        />
                      </button>
                    ))
                  )
                ) : (
                  filteredLogos.length === 0 && tmdbId !== null ? (
                    <div className="col-span-2">
                      <Empty>No matching logos found</Empty>
                    </div>
                  ) : (
                    filteredLogos.map((img) => (
                      <button
                        key={img.filePath}
                        onClick={() => setSelectedLogo({ source: "tmdb", path: img.filePath })}
                        className={cn(
                          "aspect-[2/3] rounded overflow-hidden ring-2 bg-muted/50 transition-all",
                          selectedLogo?.source === "tmdb" && selectedLogo.path === img.filePath
                            ? "ring-primary"
                            : "ring-transparent hover:ring-muted-foreground"
                        )}
                      >
                        <img
                          src={`${TMDB_THUMB_BASE}${img.filePath}`}
                          className="w-full h-full object-contain p-1"
                          alt=""
                          loading="lazy"
                        />
                      </button>
                    ))
                  )
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right column — preview */}
        <div className="flex flex-col gap-3 w-[45%] min-w-0">
          <p className="text-sm font-medium shrink-0">Preview</p>
          <div className="relative aspect-[2/3] w-full overflow-hidden rounded-md bg-muted">
            <img
              src={previewUrl ?? thumbUrl}
              className="w-full h-full object-cover"
              alt="Poster preview"
            />
            {phase === "generating" && (
              <div className="absolute inset-0 flex items-center justify-center bg-background/60">
                <Spinner />
              </div>
            )}
          </div>
          {selectedLogo?.source === "tmdb" && (
            <p className="text-xs text-muted-foreground truncate">
              Logo: {selectedLogo.path}
            </p>
          )}
          {selectedLogo?.source === "upload" && (
            <p className="text-xs text-muted-foreground">
              Logo: uploaded file
            </p>
          )}
        </div>
      </div>

      <Separator className="shrink-0" />

      <DialogFooter className="p-4 sm:p-5 shrink-0 flex-col gap-2">
        {errorMessage && (
          <p className="text-sm text-destructive w-full text-right">{errorMessage}</p>
        )}
        <div className="flex gap-2 justify-end">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={selectedImage === null || phase === "generating" || phase === "saving"}
            onClick={() => previewMutation.mutate()}
          >
            {phase === "generating" && <Spinner data-icon="inline-start" />}
            Generate Preview
          </Button>
          <Button
            disabled={phase !== "previewed" || phase === "saving"}
            onClick={() => saveMutation.mutate()}
          >
            {phase === "saving" && <Spinner data-icon="inline-start" />}
            Save
          </Button>
        </div>
      </DialogFooter>
    </DialogContent>
  </Dialog>
  ```

  **Required imports** (adjust paths to match project):
  ```ts
  "use client"
  import * as React from "react"
  import { useQuery, useMutation } from "@tanstack/react-query"
  import { useDropzone } from "react-dropzone"
  import { Upload } from "lucide-react"
  import { Badge } from "@/components/ui/badge"
  import { Button } from "@/components/ui/button"
  import { Card, CardContent } from "@/components/ui/card"
  import {
    Dialog, DialogContent, DialogDescription,
    DialogFooter, DialogHeader, DialogTitle,
  } from "@/components/ui/dialog"
  import { Empty } from "@/components/ui/empty"
  import { Separator } from "@/components/ui/separator"
  import { Skeleton } from "@/components/ui/skeleton"
  import { Spinner } from "@/components/ui/spinner"
  import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
  import { Toggle } from "@/components/ui/toggle"
  import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
  import { TMDB_THUMB_BASE } from "@/lib/constants"
  import { cn } from "@/lib/utils"
  ```

  Note: the TMDB thumbnail buttons already use the correct `selectedImage?.source === "tmdb" && selectedImage.path === img.filePath` pattern in the layout JSX above. Ensure this pattern is used consistently — do not use `selected === img.filePath`.

- [ ] **Step 4: Typecheck**

  ```bash
  npm run typecheck 2>&1 | head -40
  ```
  Expected: no errors in `components/poster-editor-dialog.tsx`. Fix any type errors before continuing.

- [ ] **Step 5: Commit**

  ```bash
  git add components/poster-editor-dialog.tsx
  git commit -m "feat: poster editor dialog with react-dropzone upload card"
  ```

---

## Task 6: Wire up grid + poster card

**Skills:** `tanstack-query`

**Files:**
- Modify: `components/poster-card.tsx`
- Modify: `components/poster-grid.tsx`

- [ ] **Step 1: Load skills**

  Read the following skills in full before proceeding:
  - `superpowers:tanstack-query`

- [ ] **Step 2: Enable Edit Poster in poster-card.tsx**

  Replace the current `<DropdownMenuItem disabled onSelect={onEditPoster}>` block with the guarded form (same pattern as `onInfoClick`):

  ```tsx
  // Before (single block to replace):
  <DropdownMenuItem disabled onSelect={onEditPoster}>
    <Pencil />
    Edit Poster
  </DropdownMenuItem>

  // After:
  {onEditPoster && (
    <DropdownMenuItem onSelect={onEditPoster}>
      <Pencil />
      Edit Poster
    </DropdownMenuItem>
  )}
  ```

- [ ] **Step 3: Wire editor dialog into poster-grid.tsx**

  Add state at the top of `PosterGrid`:
  ```ts
  const [editPosterTitle, setEditPosterTitle] = React.useState<string | null>(null)
  ```

  Add `onEditPoster` prop to the `PosterCard` callsite inside the virtualizer:
  ```tsx
  onEditPoster={() => setEditPosterTitle(poster.dirTitle)}
  ```

  Add import at top:
  ```ts
  import { PosterEditorDialog } from "@/components/poster-editor-dialog"
  ```

  Add the dialog after the existing `{infoDialogTitle !== null && ...}` block (before the closing `</div>` of `PosterLoadingContext.Provider`):
  ```tsx
  {editPosterTitle !== null && (
    <PosterEditorDialog
      open={!!editPosterTitle}
      onOpenChange={(open) => { if (!open) setEditPosterTitle(null) }}
      folderId={folderId}
      dirTitle={editPosterTitle}
      thumbUrl={posters.find((p) => p.dirTitle === editPosterTitle)?.thumbUrl ?? ""}
      onSaved={() => {
        void qc.invalidateQueries({ queryKey: ["posters", folderId] })
        setEditPosterTitle(null)
      }}
    />
  )}
  ```

- [ ] **Step 4: Typecheck**

  ```bash
  npm run typecheck 2>&1 | head -30
  ```
  Expected: no errors.

- [ ] **Step 5: Smoke-test in browser**

  1. Open the app
  2. Click "..." on any poster card
  3. Verify "Edit Poster" menu item is visible and clickable
  4. Click it — editor dialog opens, info loads, TMDB images appear (if matched)
  5. Upload card is the first slot in the grid
  6. Select an image → Generate Preview → wait → preview appears in right pane
  7. Click Save → dialog closes, thumbnail refreshes

- [ ] **Step 6: Commit**

  ```bash
  git add components/poster-card.tsx components/poster-grid.tsx
  git commit -m "feat: wire poster editor dialog into grid"
  ```

---

## Task 7: Final typecheck + lint

**Skills:** none

- [ ] **Step 1: Full typecheck**

  ```bash
  npm run typecheck
  ```
  Expected: zero errors. Fix any remaining issues.

- [ ] **Step 2: Lint**

  ```bash
  npm run lint
  ```
  Fix any lint errors.

- [ ] **Step 3: Run tests**

  ```bash
  npm test
  ```
  Expected: all existing tests pass (no new tests required for this feature — the logic is pure server I/O and UI interaction, best tested manually).

- [ ] **Step 4: Final commit**

  ```bash
  git add -A
  git commit -m "chore: final typecheck + lint pass for poster editor"
  ```
