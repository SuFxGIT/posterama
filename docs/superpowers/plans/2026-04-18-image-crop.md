# Image Crop Feature — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an interactive pan/zoom crop control to the Poster Editor Dialog so the cropped region of a selected image is used as input for the preview composite.

**Architecture:** `react-easy-crop` renders a 2:3 constrained cropper in the right-column preview pane. On "Generate Preview", a canvas crops the selected image client-side to a JPEG blob, uploads it via the existing `/editor/upload` endpoint, and passes the resulting `uploadKey` to the existing `/editor/preview` endpoint. No server changes.

**Tech Stack:** react-easy-crop, Canvas API (browser), existing fetch endpoints

---

## File Map

| File | Change |
|------|--------|
| `package.json` | Add `react-easy-crop` dependency |
| `components/poster-editor-dialog.tsx` | Add crop state + helper + Cropper UI + updated mutation |

---

### Task 1: Install react-easy-crop

**Skills:** none

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Install the package**

```bash
cd /mnt/user/projects/git/posterama
npm install react-easy-crop
```

Expected output: `added 1 package` (or similar). No peer dependency warnings for React 19.

- [ ] **Step 2: Verify types are bundled**

```bash
cat node_modules/react-easy-crop/dist/index.d.ts | head -5
```

Expected: TypeScript declarations present (package bundles its own types — no `@types/react-easy-crop` needed).

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: add react-easy-crop dependency"
```

---

### Task 2: Add crop helper, state, and cropperSrc to the component

**Skills:** none

**Files:**
- Modify: `components/poster-editor-dialog.tsx`

- [ ] **Step 1: Add imports**

At the top of `components/poster-editor-dialog.tsx`, replace the existing constants import line:

```ts
import { TMDB_THUMB_BASE, TMDB_THUMB_BASE_WIDE } from "@/lib/constants"
```

with:

```ts
import { TMDB_THUMB_BASE, TMDB_THUMB_BASE_WIDE, TMDB_IMAGE_BASE } from "@/lib/constants"
import Cropper from "react-easy-crop"
import type { Point, Area } from "react-easy-crop"
```

- [ ] **Step 2: Add `cropImageToBlob` helper**

Add this function at module level, directly above the `UploadCard` component (before `function UploadCard`):

```ts
async function cropImageToBlob(src: string, pixels: Area): Promise<Blob> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = "anonymous"
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })

  const canvas = document.createElement("canvas")
  canvas.width = pixels.width
  canvas.height = pixels.height
  const ctx = canvas.getContext("2d")!
  ctx.drawImage(
    image,
    pixels.x, pixels.y, pixels.width, pixels.height,
    0, 0, pixels.width, pixels.height
  )

  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("canvas.toBlob failed"))),
      "image/jpeg",
      0.92
    )
  )
}
```

- [ ] **Step 3: Add crop state inside `PosterEditorDialog`**

After the existing state declarations (after `const [errorMessage, setErrorMessage] = React.useState<string | null>(null)`), add:

```ts
const [crop, setCrop] = React.useState<Point>({ x: 0, y: 0 })
const [zoom, setZoom] = React.useState(1)
const [croppedAreaPixels, setCroppedAreaPixels] = React.useState<Area | null>(null)
```

- [ ] **Step 4: Extend the selectedImage reset useEffect to also reset crop state**

Find the existing `useEffect` that resets phase when `selectedImage` changes (around line 224):

```ts
  React.useEffect(() => {
    if (phase === "previewed") {
      setPhase("ready")
      setPreviewKey(null)
      setPreviewUrl(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedImage])
```

Replace it with:

```ts
  React.useEffect(() => {
    if (phase === "previewed") {
      setPhase("ready")
      setPreviewKey(null)
      setPreviewUrl(null)
    }
    setCrop({ x: 0, y: 0 })
    setZoom(1)
    setCroppedAreaPixels(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedImage])
```

- [ ] **Step 5: Add `cropperSrc` derived variable**

After the `originalImageUrl` declaration (around line 248):

```ts
  const originalImageUrl = `/api/asset-folders/${folderId}/posters/${encodedTitle}/image`
```

Add directly below it:

```ts
  const cropperSrc: string | null =
    selectedImage === null
      ? null
      : selectedImage.source === "tmdb"
        ? `${TMDB_IMAGE_BASE}${selectedImage.path}`
        : selectedImage.blobUrl
```

- [ ] **Step 6: Typecheck**

```bash
npm run typecheck 2>&1 | grep -E "error|Error" | head -20
```

Expected: no errors related to the new additions.

- [ ] **Step 7: Commit**

```bash
git add components/poster-editor-dialog.tsx
git commit -m "feat(editor): add crop state and cropImageToBlob helper"
```

---

### Task 3: Render the Cropper in the right column

**Skills:** none

**Files:**
- Modify: `components/poster-editor-dialog.tsx`

- [ ] **Step 1: Replace the right-column preview block**

Find the existing right column preview block (the `<div className="relative aspect-[2/3] ...">` inside the `{/* Right column — preview */}` section):

```tsx
            <div className="relative aspect-[2/3] w-full overflow-hidden rounded-none bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={
                  previewUrl ??
                  (selectedImage?.source === "tmdb"
                    ? `${TMDB_THUMB_BASE_WIDE}${selectedImage.path}`
                    : selectedImage?.source === "upload"
                      ? selectedImage.blobUrl
                      : originalImageUrl)
                }
                className="w-full h-full object-cover"
                alt="Poster preview"
              />
              {phase === "generating" && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/60">
                  <Spinner />
                </div>
              )}
            </div>
```

Replace with:

```tsx
            <div className="relative aspect-[2/3] w-full overflow-hidden rounded-none bg-muted">
              {selectedImage !== null && phase !== "previewed" && phase !== "saving" ? (
                <Cropper
                  image={cropperSrc!}
                  crop={crop}
                  zoom={zoom}
                  aspect={2 / 3}
                  maxZoom={5}
                  showGrid={true}
                  onCropChange={setCrop}
                  onZoomChange={setZoom}
                  onCropComplete={(_: Area, pixels: Area) => setCroppedAreaPixels(pixels)}
                  mediaProps={{ crossOrigin: "anonymous" }}
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={previewUrl ?? originalImageUrl}
                  className="w-full h-full object-cover"
                  alt="Poster preview"
                />
              )}
              {phase === "generating" && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/60">
                  <Spinner />
                </div>
              )}
            </div>
```

- [ ] **Step 2: Update the Generate Preview button disabled condition**

Find:

```tsx
            <Button
              disabled={selectedImage === null || phase === "generating" || phase === "saving"}
              onClick={() => previewMutation.mutate()}
            >
```

Replace with:

```tsx
            <Button
              disabled={selectedImage === null || croppedAreaPixels === null || phase === "generating" || phase === "saving"}
              onClick={() => previewMutation.mutate()}
            >
```

- [ ] **Step 3: Typecheck**

```bash
npm run typecheck 2>&1 | grep -E "error|Error" | head -20
```

Expected: no errors.

- [ ] **Step 4: Manual smoke test**

Start the dev server (`npm run dev`) and:
1. Open the Poster Editor Dialog on any matched media item
2. Select a TMDB poster image — the right column should show the Cropper control
3. Pan and zoom the cropper — crop handle moves correctly
4. Switch the selected image — cropper resets to center
5. **Generate Preview button is disabled** until the full-res image finishes loading in the cropper (this is expected — `croppedAreaPixels` starts as `null` and is set by `onCropComplete` once the image loads). Wait for the image to load, then the button becomes enabled.
6. Click "Generate Preview" — preview is generated using the un-cropped original image path (crop wiring comes in Task 4)

- [ ] **Step 5: Commit**

```bash
git add components/poster-editor-dialog.tsx
git commit -m "feat(editor): render react-easy-crop in preview pane"
```

---

### Task 4: Wire canvas crop into previewMutation

**Skills:** none

**Files:**
- Modify: `components/poster-editor-dialog.tsx`

- [ ] **Step 1: Replace `previewMutation.mutationFn`**

Find the existing `previewMutation`:

```ts
  const previewMutation = useMutation({
    mutationFn: () => {
      const image = toPayloadImage(selectedImage!)
      const logo = selectedLogo ? toPayloadImage(selectedLogo) : undefined
      return fetch(`/api/asset-folders/${folderId}/editor/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image, logo }),
      }).then(async (r) => {
        if (!r.ok) throw new Error(`${r.status}`)
        return r.json() as Promise<{ previewKey: string }>
      })
    },
```

Replace the `mutationFn` (keep `onMutate`, `onSuccess`, `onError` unchanged):

```ts
  const previewMutation = useMutation({
    mutationFn: async () => {
      // 1. Canvas-crop the selected image into a JPEG blob.
      //    Note: for user-uploaded images, handleUpload already uploaded the full file to
      //    /editor/upload to get a blobUrl for display. That uploadKey is intentionally
      //    unused here — we re-upload only the cropped region. Trade-off accepted per spec.
      const blob = await cropImageToBlob(cropperSrc!, croppedAreaPixels!)

      // 2. Upload cropped blob → get uploadKey
      const formData = new FormData()
      formData.append("file", blob, "crop.jpg")
      const uploadRes = await fetch(`/api/asset-folders/${folderId}/editor/upload`, {
        method: "POST",
        body: formData,
      })
      if (!uploadRes.ok) throw new Error(`upload ${uploadRes.status}`)
      const { uploadKey } = await uploadRes.json() as { uploadKey: string }

      // 3. Request preview composite using the uploaded crop as the image
      const logo = selectedLogo ? toPayloadImage(selectedLogo) : undefined
      const previewRes = await fetch(`/api/asset-folders/${folderId}/editor/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image: { source: "upload", uploadKey },
          logo,
        }),
      })
      if (!previewRes.ok) throw new Error(`preview ${previewRes.status}`)
      return previewRes.json() as Promise<{ previewKey: string }>
    },
```

- [ ] **Step 2: Typecheck**

```bash
npm run typecheck 2>&1 | grep -E "error|Error" | head -20
```

Expected: no errors.

- [ ] **Step 3: Lint**

```bash
npm run lint 2>&1 | grep -E "error|warning" | head -20
```

Expected: no new errors. (The `@next/next/no-img-element` suppression comment already in the file is unchanged.)

- [ ] **Step 4: Manual end-to-end test**

With `npm run dev` running:
1. Open Poster Editor Dialog on any matched media item
2. Select a TMDB poster — cropper appears
3. Pan the crop so a specific region is framed (e.g. offset top)
4. Click **Generate Preview**
5. The preview pane should switch to show the composite with the _cropped_ region as the background image — not the full uncropped poster
6. Click **Save** — poster file on disk should use the cropped image
7. Repeat with an uploaded image (drag a local JPEG into the upload slot) — same crop behaviour

- [ ] **Step 5: Commit**

```bash
git add components/poster-editor-dialog.tsx
git commit -m "feat(editor): canvas crop selected image before preview generation"
```
