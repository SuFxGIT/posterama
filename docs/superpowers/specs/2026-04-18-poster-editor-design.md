# Poster Editor — Design Spec

**Date:** 2026-04-18  
**Status:** Draft

---

## 1. Overview

Add a Poster Editor modal accessible from the "..." dropdown on every poster card. The user browses TMDB images (posters, backdrops, logos), selects a base image and an optional logo, generates a preview composite using ImageMagick, and saves the result to disk — overwriting the existing `poster.*` file in the media folder.

This is Phase 1: hardcoded center-logo compositing only. Template engine, Fanart.tv integration, and custom image upload are deferred to future phases.

---

## 2. Scope

### In scope
- "Edit Poster" menu item enabled on all cards (matched and unmatched)
- TMDB images endpoint (`/movie/{id}/images`, `/tv/{id}/images`) proxied via a new API route
- Preview generation: ImageMagick composite written to a temp file in THUMBS_DIR
- Preview serving: new route to serve the temp file by key
- Save: copy temp file → poster on disk, delete temp, bust thumb cache
- UI: two-column dialog with tabs (Images / Logos), toolbar filters, preview pane, Generate Preview + Save buttons
- Dockerfile: install `imagemagick` via apt

### Out of scope (future)
- Template engine / user-defined ImageMagick steps
- Fanart.tv logos
- Custom image upload
- Bulk auto-generation

---

## 3. File Map

| File | Change |
|------|--------|
| `Dockerfile.dev` | Add `apt-get install -y imagemagick` |
| `Dockerfile` | Add `apt-get install -y imagemagick` |
| `lib/constants.ts` | Add `TMDB_IMAGE_BASE`, `PREVIEW_FILE_PREFIX` |
| `lib/poster-composite.ts` | **New** — ImageMagick composite logic |
| `app/api/tmdb/images/route.ts` | **New** — TMDB images proxy |
| `app/api/asset-folders/[id]/editor/preview/route.ts` | **New** — generate preview temp file |
| `app/api/asset-folders/[id]/editor/preview/[key]/route.ts` | **New** — serve preview temp file |
| `app/api/asset-folders/[id]/editor/save/route.ts` | **New** — copy preview → poster on disk |
| `components/poster-editor-dialog.tsx` | **New** — the editor modal |
| `components/poster-card.tsx` | Enable "Edit Poster" item, accept `onEditPoster` prop |
| `components/poster-grid.tsx` | Pass `onEditPoster` handler, add editor dialog state |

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
export const TMDB_THUMB_BASE = "https://image.tmdb.org/t/p/w185"   // for thumbnails in the grid
export const PREVIEW_FILE_PREFIX = "_preview_"
```

`TMDB_POSTER_BASE` (existing, `w92`) is retained unchanged.

---

## 6. `lib/poster-composite.ts`

### Purpose
Download base image and optional logo from TMDB CDN, composite them using ImageMagick `convert`, write result to `outPath`. Shared by both the preview route and (in future) bulk generation.

### Types
```ts
export type CompositeParams = {
  imagePath: string    // TMDB path e.g. "/abc.jpg" — full URL built internally
  logoPath?: string    // TMDB path e.g. "/xyz.png" — optional
  outPath: string      // absolute path to write result (caller provides)
}
```

### Logic
1. Create a temp working directory under `THUMBS_DIR` using `fs.mkdtempSync`
2. Download `TMDB_IMAGE_BASE + imagePath` to `<tempDir>/base.jpg` using `fetch`
3. If `logoPath`: download `TMDB_IMAGE_BASE + logoPath` to `<tempDir>/logo.png`
4. Build the `convert` argument array:
   - Base args: `base.jpg -resize 1000x1500^ -gravity Center -extent 1000x1500`
   - If logo: `( logo.png -resize 700x300 ) -gravity Center -composite`
   - Output: `outPath`
5. Execute: `execFile("convert", args)` — no shell string, no injection risk
6. Delete temp working directory
7. On any error: delete temp directory before rethrowing

### Error handling
- Non-zero exit from `convert` → throw with stderr content as message
- Network failure downloading images → throw
- Caller is responsible for cleaning up `outPath` on error if needed

### ImageMagick command (Phase 1 — center logo)
```
convert base.jpg \
  -resize 1000x1500^ \
  -gravity Center \
  -extent 1000x1500 \
  ( logo.png -resize 700x300 ) \
  -gravity Center \
  -composite \
  out.jpg
```
When no logo: omit the logo and `-composite` args.

---

## 7. `app/api/tmdb/images/route.ts`

```
GET /api/tmdb/images?tmdbId={id}&mediaType=movie|tv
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

### Error handling
- Missing `tmdbId` or `mediaType` → 400
- Missing TMDB API key → 503
- TMDB upstream error → forward TMDB status code, return `{ error: string }`

---

## 8. `app/api/asset-folders/[id]/editor/preview/route.ts`

```
POST /api/asset-folders/[id]/editor/preview
```

Body:
```ts
{
  tmdbId: number
  mediaType: "movie" | "tv"
  imagePath: string      // TMDB image path
  logoPath?: string      // TMDB logo path, optional
}
```

### Logic
1. Validate body with zod: `imagePath` must start with `/`, `logoPath` optional same rule
2. Look up folder by `id` — 404 if not found
3. Generate `previewKey = PREVIEW_FILE_PREFIX + nanoid(10)` (e.g. `_preview_abc1234567`)
4. `outPath = join(THUMBS_DIR, previewKey + ".jpg")`
5. Call `posterComposite({ imagePath, logoPath, outPath })`
6. Return `{ previewKey }`

### Error handling
- Composite failure → 500 with `{ error: string }` (IM stderr)
- outPath is never written to by the client — it's computed server-side from nanoid

### Security
- `imagePath` / `logoPath` are used only to build TMDB CDN URLs — they are not used as filesystem paths
- All TMDB URL construction is done server-side in `poster-composite.ts`
- `previewKey` is validated on serve/save to start with `PREVIEW_FILE_PREFIX`

---

## 9. `app/api/asset-folders/[id]/editor/preview/[key]/route.ts`

```
GET /api/asset-folders/[id]/editor/preview/{key}
```

### Logic
1. Validate `key` starts with `PREVIEW_FILE_PREFIX` — 400 if not
2. Validate `key` contains no path separators — 400 if not  
3. Resolve `filePath = join(THUMBS_DIR, key + ".jpg")`
4. Verify path starts with `THUMBS_DIR + sep` — 403 if not (traversal guard)
5. `existsSync(filePath)` — 404 if missing
6. Read and return file with `Content-Type: image/jpeg`, `Cache-Control: no-store`

---

## 10. `app/api/asset-folders/[id]/editor/save/route.ts`

```
POST /api/asset-folders/[id]/editor/save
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
2. Resolve `previewPath = join(THUMBS_DIR, previewKey + ".jpg")`
3. Traversal guard: `previewPath.startsWith(THUMBS_DIR + sep)` — 403 if not
4. `existsSync(previewPath)` — 404 if missing
5. Look up folder by `id` — 404 if not found
6. `sanitizeTitlePath(title, folder.path)` — 400/403 on failure
7. Find existing poster: `POSTER_FILENAMES.find(name => existsSync(join(titleDir, name)))` → default to `"poster.jpg"` if none found
8. `posterDest = join(titleDir, posterFilename)`
9. `fs.copyFileSync(previewPath, posterDest)` — overwrites in place
10. `fs.unlinkSync(previewPath)` — delete temp file
11. Delete thumb cache: `const cachePath = thumbCachePath(id, decodedTitle); if (existsSync(cachePath)) unlinkSync(cachePath)`
12. Return `{ ok: true }`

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
  displayTitle: string
  year: number | null
  folderPath: string
  tmdbId: number | null
  mediaType: "movie" | "tv" | null
  thumbUrl: string          // current poster — shown as initial preview
  onSaved: () => void       // called after successful save (triggers card refresh)
}
```

### State
```ts
type EditorPhase = "idle" | "ready" | "generating" | "previewed" | "saving"

// Internal state:
selectedImagePath: string | null      // selected from Images tab
selectedLogoPath: string | null       // selected from Logos tab
activeTab: "images" | "logos"
imageTypeFilter: "posters" | "backdrops"
textlessFilter: boolean               // default true
phase: EditorPhase
previewKey: string | null             // returned from preview API
previewUrl: string | null             // built from previewKey
errorMessage: string | null
```

When `selectedImagePath` changes (after a preview has been generated), reset `phase` to `"ready"` and clear `previewKey`/`previewUrl` — user must re-generate.

### Data fetching
- `useQuery({ queryKey: ["tmdb-images", tmdbId, mediaType], queryFn: () => fetch("/api/tmdb/images?...").then(r => r.json()), enabled: open && tmdbId != null })`
- When `tmdbId` is null: images/logos tabs show an empty state with text "No TMDB match — images unavailable"
- Loading state: spinner in place of the image grid

### Image grid filtering
Images tab:
- `imageTypeFilter === "posters"` → show `posters` array; `"backdrops"` → show `backdrops` array
- `textlessFilter` → additionally filter by `isoLang === null`
- If filter produces 0 results: show empty state "No textless images found — try disabling the textless filter"

Logos tab:
- Always shows `logos` array
- `textlessFilter` → filter by `isoLang === null`
- Skip `.svg` logos (`fileType === ".svg"`) — ImageMagick handles PNGs reliably; SVG support deferred

### Layout structure
```
<Dialog>
  <DialogContent className="max-w-4xl h-[85vh] flex flex-col">
    <DialogHeader>
      <DialogTitle>{displayTitle} {year && `(${year})`}</DialogTitle>
      <Badge>{dirTitle}</Badge>
      <DialogDescription>{folderPath}</DialogDescription>
    </DialogHeader>

    <div className="flex gap-4 flex-1 overflow-hidden">
      {/* Left column — ~55% */}
      <div className="flex flex-col gap-2 w-[55%]">
        <Tabs value={activeTab} onValueChange={...}>
          <TabsList>
            <TabsTrigger value="images">Images</TabsTrigger>
            <TabsTrigger value="logos">Logos</TabsTrigger>
          </TabsList>
        </Tabs>

        {/* Toolbar */}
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

    <DialogFooter>
      <Button variant="outline" onClick={close}>Cancel</Button>
      <Button
        disabled={!selectedImagePath || phase === "generating" || phase === "saving"}
        onClick={handleGeneratePreview}>
        {phase === "generating" ? <Spinner /> : null} Generate Preview
      </Button>
      <Button
        disabled={phase !== "previewed" || phase === "saving"}
        onClick={handleSave}>
        {phase === "saving" ? <Spinner /> : null} Save
      </Button>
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
    body: JSON.stringify({ tmdbId, mediaType, imagePath: selectedImagePath, logoPath: selectedLogoPath ?? undefined })
  }).then(r => r.json()),
  onMutate: () => setPhase("generating"),
  onSuccess: ({ previewKey }) => {
    setPreviewKey(previewKey)
    setPreviewUrl(`/api/asset-folders/${folderId}/editor/preview/${previewKey}`)
    setPhase("previewed")
  },
  onError: () => { setPhase("ready"); setErrorMessage("Preview generation failed") }
})
```

**Save:**
```ts
useMutation({
  mutationFn: () => fetch(`/api/asset-folders/${folderId}/editor/save`, {
    method: "POST",
    body: JSON.stringify({ previewKey, title: encodeURIComponent(dirTitle) })
  }).then(r => r.json()),
  onMutate: () => setPhase("saving"),
  onSuccess: () => { onSaved(); onOpenChange(false) },
  onError: () => { setPhase("previewed"); setErrorMessage("Save failed") }
})
```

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
{editPosterTitle && (() => {
  const poster = posters.find(p => p.dirTitle === editPosterTitle)
  const match = poster ? matches[poster.dirTitle] : undefined
  return (
    <PosterEditorDialog
      open={!!editPosterTitle}
      onOpenChange={(open) => { if (!open) setEditPosterTitle(null) }}
      folderId={folderId}
      dirTitle={editPosterTitle}
      displayTitle={poster?.displayTitle ?? editPosterTitle}
      year={poster?.year ?? null}
      folderPath={folderPath}   // passed down from page
      tmdbId={match?.tmdbId ?? null}
      mediaType={match?.mediaType ?? null}
      thumbUrl={poster?.thumbUrl ?? ""}
      onSaved={() => {
        queryClient.invalidateQueries({ queryKey: ["posters", folderId] })
        setEditPosterTitle(null)
      }}
    />
  )
})()}
```

**`folderPath` availability:** The grid needs the folder's filesystem path to pass to the dialog (for display in `DialogDescription`). This is already available — `assetFolders` table has `path`, and the posters page already fetches the folder. Pass it down as a prop or read from the posters query response. Exact wiring is implementation detail.

**`match` shape for editor:** The `matches` map currently holds `MatchEntry` (`{ tmdbId, mediaType, matchSource }`). These are the fields needed by the editor. No schema changes required.

---

## 14. Data flow summary

```
User opens modal
  → useQuery fetches /api/tmdb/images
  → grid shows filtered thumbnails

User selects image (+ optional logo)
  → phase: idle → ready

User clicks "Generate Preview"
  → POST /api/asset-folders/[id]/editor/preview
      → poster-composite.ts downloads images, runs convert, writes _preview_*.jpg to THUMBS_DIR
      → returns { previewKey }
  → preview img src = /api/asset-folders/[id]/editor/preview/{previewKey}
  → phase: ready → generating → previewed

User clicks "Save"
  → POST /api/asset-folders/[id]/editor/save
      → copies _preview_*.jpg → poster.jpg on disk
      → deletes temp file
      → busts thumb cache
  → onSaved() → invalidate posters query → modal closes
  → phase: previewed → saving → (closed)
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
