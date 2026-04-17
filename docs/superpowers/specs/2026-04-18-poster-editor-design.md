# Poster Editor — Design Spec

**Date:** 2026-04-18  
**Status:** Draft

---

## 1. Overview

Add a Poster Editor modal accessible from the "..." dropdown on every poster card. The user browses TMDB images (posters, backdrops, logos), selects a base image and an optional logo, generates a preview composite using ImageMagick, and saves the result to disk — overwriting the existing `poster.*` file in the media folder.

This is Phase 1: hardcoded center-logo compositing only. Template engine and Fanart.tv integratione phases.

---

## 2. Scope

### In scope
- "Edit Poster" menu item enabled on all cards (matched and unmatched)
- TMDB images endpoint (`/movie/{id}/images`, `/tv/{id}/images`) proxied via a new API route
- Preview generation: ImageMagick composite written to a temp file in THUMBS_DIR
- Preview serving: new route to serve the temp file by key
- Save: copy temp file → poster on disk, delete temp, bust thumb cache
- UI: two-column dialog with tabs (Images / Logos), toolbar filters, preview pane, Generate Preview + Save buttons
- Custom image upload via drag-and-drop or file picker (`react-dropzone`) — upload card is always the first slot in the image grid on both tabs
- Dockerfile: install `imagemagick` via apt

### Out of scope (future)
- Template engine / user-defined ImageMagick steps
- Fanart.tv logos
- Bulk auto-generation

---

## 3. File Map

| File | Change |
|------|--------|
| `Dockerfile.dev` | Add `apt-get install -y imagemagick` |
| `Dockerfile` | Add `apt-get install -y imagemagick` |
| `lib/constants.ts` | Add `TMDB_IMAGE_BASE`, `PREVIEW_FILE_PREFIX`, `UPLOAD_FILE_PREFIX` |
| `lib/poster-composite.ts` | **New** — ImageMagick composite logic |
| `app/api/tmdb/images/route.ts` | **New** — TMDB images proxy |
| `app/api/asset-folders/[id]/editor/preview/route.ts` | **New** — generate preview temp file |
| `app/api/asset-folders/[id]/editor/preview/[key]/route.ts` | **New** — serve preview temp file |
| `app/api/asset-folders/[id]/editor/save/route.ts` | **New** — copy preview → poster on disk |
| `app/api/asset-folders/[id]/editor/upload/route.ts` | **New** — accept uploaded image file, save as `_upload_` temp |
| `components/poster-editor-dialog.tsx` | **New** — the editor modal |
| `components/poster-card.tsx` | Enable "Edit Poster" item, accept `onEditPoster` prop |
| `components/poster-grid.tsx` | Pass `onEditPoster` handler, add editor dialog state |
| `components/ui/tabs.tsx` | **Install** via `npx shadcn@latest add tabs` — not currently in project |
| `package.json` | Add `react-dropzone` dependency
| `components/ui/tabs.tsx` | **Install** via `npx shadcn@latest add tabs` — not currently in project |
| `package.json` | Add `react-dropzone` dependency |

---

## 4. Dockerfiles

Both `Dockerfile.dev` and `Dockerfile` need ImageMagick installed. For `node:24-slim` (Debian):

```dockerfile
RUN apt-get update && apt-get install -y --no-install-recommends imagemagick && rm -rf /var/lib/apt/lists/*
```

This installs ImageMagick 6 (Debian repos), providing the `convert` CLI tool. Sufficient for Phase 1.

---

## 5. `lib/constants.ts` additions

```ts
export const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/original"
export const UPLOAD_FILE_PREFIX = "_upload_"
export const TMDB_THUMB_BASE = "https://image.tmdb.org/t/p/w185"   // for thumbnails in the grid
export const PREVIEW_FILE_PREFIX = "_preview_"
export const UPLOAD_FILE_PREFIX = "_upload_"
```

`TMDB_POSTER_BASE` (existing, `w92`) is retained unchanged.

---

## 6. `lib/poster-composite.ts`

### Purpose
Download base image and optional logo from TMDB CDN, composite them using ImageMagick `convert`, write result to `outPath`. Shared by both the preview route and (in future) bulk generation.
// Discriminated union — either a TMDB CDN path or a pre-uploaded local file
export type ImageSource =
  | { kind: "tmdb"; path: string }    // TMDB path e.g. "/abc.jpg" — downloaded from CDN
  | { kind: "local"; key: string }    // _upload_ key already saved in THUMBS_DIR

export type CompositeParams = {
  image: ImageSource
  logo?: ImageSource
// Discriminated union — either a TMDB CDN path or a pre-uploaded local file
export type ImageSource =
  | { kind: "tmdb"; path: string }    // TMDB path e.g. "/abc.jpg" — downloaded from CDN
  | { kind: "local"; key: string }    // _upload_ key already saved in THUMBS_DIR

export type CompositeParams = {
  iResolve base image path:
   - If `image.kind === "tmdb"`: download `TMDB_IMAGE_BASE + image.path` to `<tempDir>/base.jpg` using `fetch` (TMDB posters/backdrops are JPEG; explicit extension ensures IM format detection is reliable)
   - If `image.kind === "local"`: validate key starts with `UPLOAD_FILE_PREFIX` and contains no separators; `basePath = join(THUMBS_DIR, image.key)` — no download needed
3. If `logo`:
   - If `logo.kind === "tmdb"`: download `TMDB_IMAGE_BASE + logo.path` to `<tempDir>/logo.png`
   - If `logo.kind === "local"`: validate key starts with `UPLOAD_FILE_PREFIX`; `logoPath = join(THUMBS_DIR, logo.key)`
4. Build the `convert` argument array as `string[]` — each token is a **separate element**, no shell escaping:
   ```ts
   const args: string[] = [
     basePath,
     "-resize", "1000x1500^",
     "-gravity", "Center",
     "-extent", "1000x1500",
     "+repage",                         // reset virtual canvas after extent
     ...(logoPath ? [
       "(",                             // IM sub-expression — not shell-escaped in execFile array
       logoPathd === "tmdb"`: download `TMDB_IMAGE_BASE + logo.path` to `<tempDir>/logo.png`
   - If `logo.kind === "local"`: validate key starts with `UPLOAD_FILE_PREFIX`; `logoPath = join(THUMBS_DIR, logo.key)`
4. Build the `convert` argument array as `string[]` — each token is a **separate element**, no shell escaping:
   ```ts
   const args: string[] = [
     basePath,
     "-resize", "1000x1500^",
     "-gravity", "Center",
     "-extent", "1000x1500",
     "+repage",                         // reset virtual canvas after extent
     ...(logoPath ? [
       "(",                             // IM sub-expression — not shell-escaped in execFile array
       logoPath,
       "-resize", "700x300",
       ")",
       "-gravity", "Center",
       "-composite",
     ] : []),
     "-quality", "95",                  // PNG: Zlib level 9 + filter 5
     "-strip",                          // remove EXIF/metadata to reduce file size
     outPath,
   ]
   ```
5. Execute: `execFile("convert", args)` — no shell string, no injection risk. Note: `convert` is ImageMagick 6 (installed via Debian apt). IM7 users would use `magick` instead.
6. Delete temp working directory
7. On any error: delete temp directory before rethrowing

### Error handling
- Non-zero exit from `convert` → delete temp dir, throw with stderr content as message
- Network failure downloading images → delete temp dir, throw
- Temp dir cleanup failure on error path → log warn, do not throw (don't mask the original error)
- Caller is responsible for cleaning up `outPath` on error if needed

### ImageMagick command (Phase 1 — center logo)
```bash
# Shell representation (note \( \) escaping required in shell)
convert base.jpg \
  -resize 1000x1500^ \
  -gravity Center \
  -extent 1000x1500 \
  +repage \
  \( logo.png -resize 700x300 \) \
  -gravity Center \
  -composite \
  -quality 95 \
  -strip \
  out.png
```

> **Shell vs execFile:** In shell, IM sub-expressions require `\(` and `\)` because bare `(` is a shell metacharacter. When passed via `execFile` args array, use `"("` and `")"` as plain strings (see Logic step 4). The execFile form is the source of truth.

When no logo: omit the `( ... )` block, `-gravity Center` (second), and `-composite` args.

---

## 7. `app/api/tmdb/images/route.ts`

```
GET /api/tmdb/images?tmdbId={id}&mediaType=movie|tv
```

Route handler must include:
```ts
export const dynamic = "force-dynamic"
```

### Logic
1. Read `tmdbApiKey` from `getSettings()` — return 503 if missing
2. Fetch `https://api.themoviedb.org/3/{mediaType}/{tmdbId}/images?include_image_language=en,null` with Bearer auth header
3. Return `{ posters, backdrops, logos }` typed as `TmdbImage[][]`

### `TmdbImage` type
```ts
type TmdbImage = {
  filePath: string          // e.g. "/abc.jpg"
  isoLang: string | null    // "en", null (textless), etc.
  aspectRatio: number
  width: number
  height: number
  voteAverage: number
  fileType?: string         // logos only: ".svg" | ".png"
}
```

### Response transformation
The TMDB API returns snake_case fields. The route maps them to `TmdbImage`:
```ts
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
```
Applied to each array: `posters.map(mapImage)`, `backdrops.map(mapImage)`, `logos.map(mapImage)`.

### Error handling
- Missing `tmdbId` or `mediaType` → 400
- Missing TMDB API key → 503
- TMDB upstream error → forward TMDB status code, return `{ error: string }`

---

## 8. `app/api/asset-folders/[id]/editor/preview/route.ts`

```
POST /api/asset-folders/[id]/editor/preview
```

Route handler signature:
```ts
export const dynamic = "force-dynamic"

eximage: { source: "tmdb"; path: string }     // TMDB path — one of source variants required
         | { source: "upload"; uploadKey: string }  // _upload_* key from upload route
  logo?: { source: "tmdb"; path: string }
        | { source: "upload"; uploadKey: string }
}
```

### Logic
1. Validate body with zod:
   - `image` must be `{ source: "tmdb", path: string }` (path starts with `/`) OR `{ source: "upload", uploadKey: string }` (uploadKey starts with `_upload_`, no separators)
   - `logo` optional, same union
Body:
```ts
{
  image: { source: "tmdb"; path: string }     // TMDB path — one of source variants required
5. Build `ImageSource` objects for `posterComposite`:
   - `image.source === "tmdb"` → `{ kind: "tmdb", path: image.path }`
   - `image.source === "upload"` → `{ kind: "local", key: image.uploadKey }` (key already validated in step 1)
6. Return `{ previewKey }`

### Error handling
- Composite failure → 500 with `{ error: "Preview generation failed" }`
- `outPath` is never written to by the client — it's computed server-side from nanoid

### Security
- TMDB `path` values are used only to construct TMDB CDN URLs — never as local filesystem paths
- `uploadKey` is validated: starts with `UPLOAD_FILE_PREFIX`, no path separators, resolved path within `THUMBS_DIR`
   - `image` must be `{ source: "tmdb", path: string }` (path starts with `/`) OR `{ source: "upload", uploadKey: string }` (uploadKey starts with `_upload_`, no separators)
   - `logo` optional, same union rule
2. Look up folder by `id` — 404 if not found
3. Generate `previewKey = PREVIEW_FILE_PREFIX + nanoid(10)` (e.g. `_preview_abc1234567`)
4. `outPath = join(THUMBS_DIR, previewKey + ".png")`
5. Call `posterComposite({ imagePath, logoPath, outPath })`
5. Build `ImageSource` objects for `posterComposite`:
   - `image.source === "tmdb"` → `{ kind: "tmdb", path: image.path }`
   - `image.source === "upload"` → `{ kind: "local", key: image.uploadKey }` (key already validated in step 1)
6. Return `{ previewKey }`

### Error handling
- Composite failure → 500 with `{ error: "Preview generation failed" }`
- `outPath` is never written to by the client — it's computed server-side from nanoid

### Security
- TMDB `path` values are used only to construct TMDB CDN URLs — never as local filesystem paths
- `uploadKey` is validated: starts with `UPLOAD_FILE_PREFIX`, no path separators, resolved path within `THUMBS_DIR`
- All TMDB URL construction is done server-side in `poster-composite.ts`
- `previewKey` is validated on serve/save to start with `PREVIEW_FILE_PREFIX`

---

## 9. `app/api/asset-folders/[id]/editor/preview/[key]/route.ts`

```
GET /api/asset-folders/[id]/editor/preview/{key}
```

Route handler signature:
```ts
export const dynamic = "force-dynamic"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; key: string }> }
) {
  const { key } = await params
  // ...
}
```

### Logic
1. Validate `key` starts with `PREVIEW_FILE_PREFIX` — 400 if not
2. Validate `key` contains no path separators — 400 if not  
3. Resolve `filePath = join(THUMBS_DIR, key + ".png")`
4. Verify path starts with `THUMBS_DIR + sep` — 403 if not (traversal guard)
5. `existsSync(filePath)` — 404 if missing
6. Read and return file with `Content-Type: image/png`, `Cache-Control: no-store`

---

## 10. `app/api/asset-folders/[id]/editor/save/route.ts`

```
POST /api/asset-folders/[id]/editor/save
```

Route handler signature:
```ts
export const dynamic = "force-dynamic"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  // ...
}
```

Body:
```ts
{
  previewKey: string   // e.g. "_preview_abc1234567"
  title: string        // URL-encoded dir title
}
```

### Logic
1. Validate `previewKey` starts with `PREVIEW_FILE_PREFIX`, no separators
2. Resolve `previewPath = join(THUMBS_DIR, previewKey + ".png")`
3. Traveapp/api/asset-folders/[id]/editor/upload/route.ts`

```
POST /api/asset-folders/[id]/editor/upload
```

Route handler signature:
```ts
export const dynamic = "force-dynamic"

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  // ...
}
```

Content-Type: `multipart/form-data`, field name `file`.

### Logic
1. Look up folder by `id` — 404 if not found
2. Parse body with `request.formData()` — 400 if `file` field is missing
3. Validate MIME type: only `image/jpeg`, `image/png`, `image/webp` — 400 otherwise
4. Validate size ≤ 20 MB — 413 otherwise
5. Determine extension from MIME: `jpg` / `png` / `webp`
6. Generate `uploadKey = UPLOAD_FILE_PREFIX + nanoid(10) + "." + ext` (e.g. `_upload_abc1234567.jpg`)
7. `destPath = join(THUMBS_DIR, uploadKey)`; write buffer to disk
8. Return `{ uploadKey }`

### Error handling
- Invalid MIME → 400 `{ error: "Unsupported file type" }`
- Size exceeded → 413 `{ error: "File too large (max 20 MB)" }`

### Security
- MIME type validated server-side (not just extension)
- `uploadKey` is server-generated — client never provides a filename
- Destination path is built from `nanoid` + extension only — no user input touches the filesystem path

---

## 12. `rsal guard: `previewPath.startsWith(THUMBS_DIR + sep)` — 403 if not
4. `existsSync(previewPath)` — 404 if missing
5. `const decodedTitle = decodeURIComponent(title)` — used in sanitize + cache bust
6. Look up folder by `id` — 404 if not found
7. `sanitizeTitlePath(decodedTitle, folder.path)` — 400/403 on failure; destructure `{ decodedTitle, titleDir }` from result
8. Find existing poster: `POSTER_FILENAMES.find(name => existsSync(join(titleDir, name)))` → default to `"poster.png"` if none found
9. `posterDest = join(titleDir, posterFilename)`
10. `fs.copyFileSync(previewPath, posterDest)` — overwrites in place
11. `fs.unlinkSync(previewPath)` — delete temp file
12. Delete thumb cache: `const cachePath = thumbCachePath(id, decodedTitle); if (existsSync(cachePath)) unlinkSync(cachePath)`
13. Return `{ ok: true }`

### Error handling
- Copy failure → 500; temp file NOT deleted (preserve for retry)
- Thumb cache deletion failure → log warn only, don't fail the request

---

## 11. `components/poster-editor-dialog.tsx`

### Props
```ts
type PosterEditorDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  folderId: string
  dirTitle: string
  thumbUrl: string          // current poster — shown as initial preview
  onSaved: () => void       // called after successful save (triggers card refresh)
}
```

Props are intentionally minimal. All display metadata (`displayTitle`, `year`, `folderPath`, `tmdbId`, `mediaType`, `genres`, `networks`, `voteAverage`, `certification`, `runtime`, `seasons`, etc.) is fetched internally from:

```
GET /api/asset-folders/{folderId}/posters/{encodeURIComponent(dirTitle)}/info
```

This is the same endpoint the `PosterInfoDialog` uses. The response shape is `PosterInfoResponse` (defined in `components/poster-info-dialog.tsx`). Fetching inside the dialog means:
- No stale data passed through props
- All metadata is available for future template engine conditions/overlays without any prop changes
- The editor is self-contained — callers only need `folderId` + `dirTitle`

```ts
conDiscriminated union for selected image/logo — either TMDB or user upload
type SelectedImage =
  | { source: "tmdb"; path: string }                             // TMDB path (thumbnails in grid)
  | { source: "upload"; uploadKey: string; blobUrl: string }    // pre-uploaded local file

// Internal state:
selectedImage: SelectedImage | null      // selected from Images tab — initially null
selectedLogo: SelectedImage | null       // selected from Logos tab — initially null
uploadingImage: boolean                  // upload in progress for Images tab — initially false
uploadingLogo: boolean                   // upload in progress for Logos tab — initially false
activeTab: "images" | "logos"            // initially "images"
imageTypeFilter: "posters" | "backdrops" // initially "posters"
textlessFilter: boolean                  // initially true
phase: EditorPhase                       // initially "idle"
previewKey: string | null                // returned from preview API — initially null
previewUrl: string | null                // built from previewKey — initially null
errorMessage: string | null              // initially null
```

Blob URL cleanup: a `useEffect` cleanup function calls `URL.revokeObjectURL(blobUrl)` when `selectedImage` or `selectedLogo` changes away from an upload, and when the dialog closes.

`tmdbId` and `mediaType` are read from `info.match`. The dialog header uses `info.media.title`, `info.media.year`, `info.folderPath`, and `info.dirTitle`. The image browser query is gated on `info.match != null`.
` becomes non-null
- `"ready"` → `"generating"` on Generate Preview click
- `"generating"` → `"previewed"` on success; `"ready"` on error
- `"previewed"` → `"ready"` when `selectedImage` changes (user must re-generate)
- `"previewed"` → `"saving"` on Save click
- `"saving"` → modal closes on success; `"previewed"` on error

State reset on image selection change: use a `useEffect` that depends on `selectedImage
activeTab: "images" | "logos"         // initially "images"
imageTypeFilter: "posters" | "backdrops"  // initially "posters"
textlessFilter: boolean               // initially true
phase: EditorPhase                    // initially "idle"
previewKey: string | null             // returned from preview API — initially null
previewUrl: string | null             // built from previewKey — initially null
errorMessage: string | null           // initially null
```

Phase transitions:
- `"idle"` → `"ready"` when `selectedImagePath` becomes non-null
- `"ready"` → `"generating"` on Generate Preview click
- `"generating"` → `"previewed"` on success; `"ready"` on error
- `"previewed"` → `"ready"` when `selectedImagePath` changes (user must re-generate)
- `"previewed"` → `"saving"` on Save click
- `"saving"` → modal closes on success; `"previewed"` on error

State reset on image selection change: use a `useEffect` that depends on `selectedImagePath`. When it fires and `phase === "previewed"`, reset `phase` to `"ready"` and clear `previewKey`/`previewUrl`.

### Data fetching
```ts
const tmdbId = info?.match?.tmdbId ?? null
const mediaType = info?.match?.mediaType ?? null

const { data: images, isLoading: imagesLoading } = useQuery<TmdbImagesResponse>({
**Upload card** is always the first cell in the 3-column grid on both the Images tab and the Logos tab. It uses `react-dropzone` (`useDropzone`) for drag-and-drop and click-to-browse. It is tab-local: the Images tab card manages `selectedImage` uploads; the Logos tab card manages `selectedLogo` uploads.

```tsx
// Upload card — always slot [0] in the grid
const isUploading = activeTab === "images" ? uploadingImage : uploadingLogo
const tabSelection = activeTab === "images" ? selectedImage : selectedLogo
const hasUpload = tabSelection?.source === "upload"

const { getRootProps, getInputProps, isDragActive } = useDropzone({
  accept: { "image/jpeg": [".jpg", ".jpeg"], "image/png": [".png"], "image/webp": [".webp"] },
  maxSize: 20 * 1024 * 1024,
  multiple: false,
  onDrop: async ([file]) => {
    if (!file) return
    const blobUrl = URL.createObjectURL(file)
    // set uploadingImage/uploadingLogo = true
    const formData = new FormData()
    formData.append("file", file)
    const res = await fetch(`/api/asset-folders/${folderId}/editor/upload`, { method: "POST", body: formData })
    if (!res.ok) { setErrorMessage("Upload failed"); return }
    const { uploadKey } = await res.json()
    // revoke previous blobUrl if old upload existed
    if (tabSelection?.source === "upload") URL.revokeObjectURL(tabSelection.blobUrl)
    // set selectedImage/selectedLogo = { source: "upload", uploadKey, blobUrl }
    // set uploadingImage/uploadingLogo = false
  },
})
```

When `hasUpload` (an image was uploaded and is the current selection):
- The card shows the uploaded image thumbnail (`<img src={tabSelection.blobUrl} />`) with the same `ring-primary` selection ring as TMDB thumbnails
- Clicking the card re-opens the file picker via `getRootProps` (allowing replacement)
- The upload card stays selected until the user picks a TMDB thumbnail instead

When no upload (idle, uploading, or TMDB is selected):
```tsx
<Card
  className={cn(
    "aspect-[2/3] cursor-pointer border-dashed",
    "hover:border-primary hover:bg-accent transition-colors",
    isDragActive && "border-primary bg-accent",
  )}
  {...getRootProps()}>
  <input {...getInputProps()} />
  <CardContent className="h-full flex flex-col items-center justify-center gap-1.5 p-2">
    {isUploading
      ? <Spinner />
      : <Upload className="text-muted-foreground" />}
    <span className="text-xs text-muted-foreground text-center leading-tight">
      {isDragActive ? "Drop here" : isUploading ? "Uploading…" : "Upload\nDrag or click"}
    </span>
  </CardContent>
</Card>
```

Images tab (TMDB grid below upload card):
- `imageTypeFilter === "posters"` → show `posters` array; `"backdrops"` → show `backdrops` array
- `textlessFilter` → additionally filter by `isoLang === null`
- If `tmdbId === null`: only the upload card is shown; no `<Empty>` needed (upload is always available)
- If filter produces 0 results AND textless is on: `<Empty>No textless results — try disabling the Textless filter</Empty>` (upload card still first)
- If filter produces 0 results AND textless is off: `<Empty>No images available</Empty>` (upload card still first)

Logos tab (TMDB grid below upload card):
- Always shows `logos` array (filtered)
- `textlessFilter` → filter by `isoLang === null`
- Skip `.svg` logos (`fileType === ".svg"`) — ImageMagick handles PNGs reliably; SVG support deferred
- If `tmdbId === null`: only the upload card is shown
- If `tmdbId != null` but all logos filtered out: `<Empty>No matching logos found</Empty>` (upload card still first)
- Loading state: `<Skeleton>` grid (3-col, matching grid proportions) while `imagesLoading`

### Image grid filtering
All empty states use the `<Empty>` component (installed: `components/ui/empty.tsx`).

Images tab:
- `imageTypeFilter === "posters"` → show `posters` array; `"backdrops"` → show `backdrops` array
- `textlessFilter` → additionally filter by `isoLang === null`
- If `tmdbId === null`: `<Empty>No TMDB match</Empty>`
- If filter produces 0 results AND textless is on: `<Empty>No textless results — try disabling the Textless filter</Empty>`
- If filter produces 0 results AND textless is off: `<Empty>No images available</Empty>`

Logos tab:
- Always shows `logos` array
- `textlessFilter` → filter by `isoLang === null`
- Skip `.svg` logos (`fileType === ".svg"`) — ImageMagick handles PNGs reliably; SVG support deferred
- If `tmdbId === null`: `<Empty>No TMDB match</Empty>`
- If `tmdbId != null` but all logos filtered out: `<Empty>No matching logos found</Empty>`

### Layout structure
Notes on shadcn rules enforced here:
- `Badge` must be inside a `flex` div with `DialogTitle`, not a direct `DialogHeader` child (matches existing `poster-info-dialog.tsx` pattern)
- `Spinner` in buttons must use `data-icon` attribute
- Loading skeletons use `<Skeleton>`, not custom `animate-pulse`
- Image thumbnail buttons: raw `<button>` is acceptable here (not shadcn `Button`) — the ring/selection pattern needs full layout control; Button variants add unwanted padding/radius. Use `cn()` for conditional classes.
- TMDB CDN `<img>` tags: using plain `<img>` (not `next/image`) for the thumbnail grid since images come from an external CDN (`image.tmdb.org`) that isn't in `next.config.mjs` remote patterns. Adding `unoptimized` next/image is also acceptable but adds no benefit for external URLs.

```tsx
<Dialog>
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

    <div className="flex gap-4 flex-1 overflow-hidden">
      {/* Left column — ~55% */}
      <div className="flex flex-col gap-2 w-[55%]">
        <Tabs value={activeTab} onValueChange={...}>
          <TabsList>
            <TabsTrigger value="images">Images</TabsTrigger>
            </* Upload card — always slot [0] */}
            <UploadCard tab={activeTab} />
            {/* TMDB thumbnails */}
            {filteredImages.map(img => (
              <button onClick={() => setSelectedImage({ source: "tmdb", path: img.filePath })}
                className={cn("aspect-[2/3] rounded overflow-hidden ring-2",
                  selectedImage?.source === "tmdb" && selectedImage.path === img.filePath
                    ? "ring-primary" : "ring-transparent")}>
                <img src={`${TMDB_THUMB_BASE}${img.filePath}`} className="w-full h-full object-cover"
        <div className="flex items-center gap-2">
          {activeTab === "images" && (
            <ToggleGroup value={imageTypeFilter} ...>
              <ToggleGroupItem value="posters">Posters</ToggleGroupItem>
              <ToggleGroupItem value="backdrops">Backdrops</ToggleGroupItem>
            </ToggleGroup>
          )}
          <Toggle pressed={textlessFilter} ...>Textless</Toggle>
        </div>

        {/* Scrollable image grid */}
        <div className="flex-1 overflow-y-auto">
          <div className="grid grid-cols-3 gap-2">
            {filteredImages.map(img => (
              <button onClick={() => selectImage(img.filePath)}
                className={cn("rounded overflow-hidden ring-2",
                  selected === img.filePath ? "ring-primary" : "ring-transparent")}>
                <img src={`${TMDB_THUMB_BASE}${img.filePath}`} ... />
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Right column — ~45% */}
      <div className="flex flex-col gap-2 w-[45%]">
        <p className="text-sm font-medium">Preview</p>
        <div className="relative aspect-[2/3] w-full overflow-hidden rounded-md bg-muted">
          <img src={previewUrl ?? thumbUrl} className="w-full h-full object-cover" />
          {phase === "generating" && <LoadingOverlay />}
        </div>
      </div>
    </div>

    <DialogFooter className="p-4 sm:p-5 shrink-0 flex-col gap-2">
      {errorMessage && (
        <p className="text-sm text-destructive w-full">{errorMessage}</p>
      )}
      <div className="flex gap-2 justify-end">
        <Button variant="outline" onClick={close}>Cancel</Button>
        <Button
          disabled={!selectedImagePath || phase === "generating" || phase === "saving"}
          onClick={handleGeneratePreview}>
          {phase === "generating" && <Spinner data-icon="inline-start" />}
          Generate Preview
        </Button>{
    const image = selectedImage!.source === "tmdb"
      ? { source: "tmdb" as const, path: selectedImage!.path }
      : { source: "upload" as const, uploadKey: (selectedImage as { source: "upload"; uploadKey: string; blobUrl: string }).uploadKey }
    const logo = selectedLogo
      ? (selectedLogo.source === "tmdb"
          ? { source: "tmdb" as const, path: selectedLogo.path }
          : { source: "upload" as const, uploadKey: (selectedLogo as { source: "upload"; uploadKey: string; blobUrl: string }).uploadKey })
      : undefined
    return fetch(`/api/asset-folders/${folderId}/editor/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image, logo })
    }).then(r => r.json())
  }ving" && <Spinner data-icon="inline-start" />}
          Save
        </Button>
      </div>
    </DialogFooter>
  </DialogContent>
</Dialog>
```

### Mutations

**Generate Preview:**
```ts
useMutation({
  mutationFn: () => fetch(`/api/asset-folders/${folderId}/editor/preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tmdbId, mediaType, imagePath: selectedImagePath, logoPath: selectedLogoPath ?? undefined })
  }).then(r => r.json()),
  onMutate: () => { setPhase("generating"); setErrorMessage(null) },
  onSuccess: ({ previewKey }) => {
    setPreviewKey(previewKey)
    setPreviewUrl(`/api/asset-folders/${folderId}/editor/preview/${previewKey}`)
    setPhase("previewed")
  },
  onError: () => { setPhase("ready"); setErrorMessage("Preview generation failed — check logs") }
})
```

**Sa3e:**
```ts
useMutation({
  mutationFn: () => fetch(`/api/asset-folders/${folderId}/editor/save`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ previewKey, title: encodeURIComponent(dirTitle) })
  }).then(r => r.json()),  // returns { ok: true } — unused
  onMutate: () => { setPhase("saving"); setErrorMessage(null) },
  on4uccess: () => { onSaved(); onOpenChange(false) },
  onError: () => { setPhase("previewed"); setErrorMessage("Save failed — please try again") }
})
```

**Error display:** `errorMessage` is rendered as a `<p className="text-sm text-destructive">` inside the footer, above the action buttons. Cleared on each new mutation start.

---

## 12. `components/poster-card.tsx` changes

- Remove `disabled` attribute from the "Edit Poster" `DropdownMenuItem`
- The item is only rendered (not just enabled) when `onEditPoster` is defined — same pattern as `onInfoClick`

No prop type changes needed — `onEditPoster?: () => void` already exists in `PosterCardProps`.

---

## 13. `components/poster-grid.tsx` changes

### State additions
```ts
const [editPosterTitle, setEditPosterTitle] = useState<string | null>(null)
```

### PosterCard callsite addition
```tsx
onEditPoster={() => setEditPosterTitle(poster.dirTitle)}
```

### Editor dialog
```tsx
{editPosterTitle && (
  <P5sterEditorDialog
    open={!!editPosterTitle}
    onOpenChange={(open) => { if (!open) setEditPosterTitle(null) }}
    folderId={folderId}
    dirTitle={editPosterTitle}
    thumbUrl={posters.find(p => p.dirTitle === editPosterTitle)?.thumbUrl ?? ""}
    onSaved={() => {
      queryClient.invalidateQueries({  below the upload card

User uploads an image (drag-and-drop or click-to-browse)
  → POST /api/asset-folders/[id]/editor/upload (multipart)
      → saves _upload_*.{ext} to THUMBS_DIR
      → returns { uploadKey }
  → selectedImage = { source: "upload", uploadKey, blobUrl } — blob shown in upload card + preview
  → phase: idle → ready

OR user selects a TMDB thumbnail
  → selectedImage = { source: "tmdb", path }
  → phase: idle → ready

User clicks "Generate Preview"
  → POST /api/asset-folders/[id]/editor/preview
      → poster-composite.ts: downloads TMDB images OR reads _upload_ files; runs convert; writes _preview_*.png to THUMBS_DIR
      → returns { previewKey }
  → preview img src = /api/asset-folders/[id]/editor/preview/{previewKey}
  → phase: ready → generating → previewed

User clicks "Save"
  → POST /api/asset-folders/[id]/editor/save
      → copies _preview_*.png → poster.png on disk
      → deletes previewtches /api/asset-folders/{id}/posters/{title}/info
      → provides tmdbId, mediaType, title, year, folderPath, genres, networks, seasons, etc.
  → useQuery fetches /api/tmdb/images (gated on info.match != null)
      → grid shows filtered thumbnails

User selects image (+ optional logo)
  → phase: idle → ready

User6clicks "Generate Preview"
  → POST /api/asset-folders/[id]/editor/preview
- TMDB `path` values from request body are used only to construct TMDB CDN URLs — never as local filesystem paths
- `uploadKey` is validated: starts with `UPLOAD_FILE_PREFIX`, no path separators, resolved path within `THUMBS_DIR`
- `previewKey` is validated: must start with `PREVIEW_FILE_PREFIX`, must not contain path separators, final resolved path must be within `THUMBS_DIR`
- Upload MIME type is validated server-side (not just file extension)
- Upload filename is server-generated from `nanoid` — no user-controlled input touches the filesystem path
  → preview img src = /api/asset-folders/[id]/editor/preview/{previewKey}
  → phase: ready → generating → previewed

User clicks "Save"
  → POST /api/asset-folders/[id]/editor/save
      → copies _preview_*.png → poster.png on disk
    7 → deletes temp file
      → busts thumb cache
- **Temp file cleanup:** Preview files (`_preview_*`) and upload files (`_upload_*`) accumulate if users abandon the editor. A scheduled maintenance task to delete `_preview_*` and `_upload_*` files older than N hours will be added in a future phase. The existing `clear-cache` maintenance route already handles `THUMBS_DIR` entirely.
- **Template engine:** `poster-composite.ts` is intentionally simple. The `ImageSource` union and `CompositeParams` type will be extended to accept a `template` parameter in a future phase.
```

---

## 15. Security considerations

- `imagePath` / `logoPath` from request body are used only to construct TMDB CDN URLs — never as local filesystem paths
- `previewKey` is validated: must start with `PREVIEW_FILE_PREFIX`, must not contain path separators, final resolved path must be within `THUMBS_DIR`
- `title` param in save route goes through `sanitizeTitlePath` (existing traversal guard)
- All TMDB API calls are server-side (API key never exposed to client)
- `execFile` is used (not `exec`) — arguments are passed as array, no shell injection risk

---

## 16. Out-of-scope decisions (documented for future phases)

- **Temp file cleanup:** Preview files prefixed `_preview_` accumulate if users never click Save. A scheduled maintenance task to delete `_preview_*` files older than N hours will be added in a future phase. The existing `clear-cache` maintenance route already handles `THUMBS_DIR` entirely.
- **Template engine:** `poster-composite.ts` is intentionally simple. The function signature (`CompositeParams`) will be extended to accept a `template` parameter in a future phase.
- **Fanart.tv logos:** The Logos tab currently only shows TMDB logos. Fanart.tv results will be merged in when that integration is built.
- **SVG logos:** Skipped in Phase 1 — ImageMagick SVG support requires additional delegates (librsvg). Only `.png` logos are offered.
