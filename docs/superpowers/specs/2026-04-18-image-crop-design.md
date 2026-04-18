# Image Crop Feature — Design Spec

**Date:** 2026-04-18
**Author:** GitHub Copilot
**Status:** Draft

---

## 1. Overview

Add an interactive crop control to the Poster Editor Dialog so that users can pan and zoom any selected image (TMDB poster, backdrop, or uploaded file) before generating a preview. The crop is always 2:3 portrait (matching the output poster dimensions).

Cropping is done entirely client-side with a Canvas. The cropped blob is uploaded through the existing `/editor/upload` endpoint and the resulting `uploadKey` is used as the image source for the preview mutation. The server is completely transparent — it treats the cropped image identically to any other upload.

---

## 2. Scope

**In scope:**
- `react-easy-crop` integration in the right-column preview pane
- Canvas-based crop helper function (adapted from the library's own demo)
- Cropped blob uploaded via the existing `/editor/upload` endpoint in `previewMutation.mutationFn`

**Out of scope:**
- Any server-side changes — `preview/route.ts`, `poster-composite.ts`, `save/route.ts` are untouched
- Cropping logos
- Adjustable aspect ratios
- Rotation / flip controls
- Crop persistence across sessions

---

## 3. File Map

| File | Change |
|------|--------|
| `package.json` | Add `react-easy-crop` dependency |
| `components/poster-editor-dialog.tsx` | Add crop state, `<Cropper>` component, canvas crop + upload inside `previewMutation` |

No other files change.

---

## 4. Frontend — `components/poster-editor-dialog.tsx`

### 4.1 New imports

```ts
import Cropper from "react-easy-crop"
import type { Point, Area } from "react-easy-crop"
```

Extend the existing constants import:

```ts
import { TMDB_THUMB_BASE, TMDB_THUMB_BASE_WIDE, TMDB_IMAGE_BASE } from "@/lib/constants"
```

### 4.2 Canvas crop helper

Add as a module-level function (not inside the component):

```ts
async function cropImageToBlob(src: string, pixels: Area): Promise<Blob> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = "anonymous"   // required for TMDB CDN → canvas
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

Notes:
- `crossOrigin = "anonymous"` is required for TMDB images (different origin) — without it the canvas is tainted and `toBlob` throws.
- The `<Cropper>` component must also set `mediaProps={{ crossOrigin: "anonymous" }}` (see §4.6) so the browser caches the image as a CORS response. Without this, `cropImageToBlob`'s `new Image()` with `crossOrigin` set will either get a tainted cached no-cors entry (old browsers) or make a redundant second network request (modern browsers with partitioned cache).
- `0.92` JPEG quality is adequate for a 1000×1500 output.
- No rotation/flip handling needed (not in scope).
- `pixels` values from `react-easy-crop` are floats; `drawImage` accepts floats natively.

### 4.3 New state (inside `PosterEditorDialog`)

```ts
const [crop, setCrop] = React.useState<Point>({ x: 0, y: 0 })
const [zoom, setZoom] = React.useState(1)
const [croppedAreaPixels, setCroppedAreaPixels] = React.useState<Area | null>(null)
```

### 4.4 Reset on image change

Extend the **existing** `useEffect` that resets phase when `selectedImage` changes to also reset crop state:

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

### 4.5 Cropper image source

The cropper must display the full-resolution image so that `croppedAreaPixels` maps 1:1 to the natural image pixels:

```ts
const cropperSrc: string | null =
  selectedImage === null
    ? null
    : selectedImage.source === "tmdb"
      ? `${TMDB_IMAGE_BASE}${selectedImage.path}`   // full-res original from TMDB CDN
      : selectedImage.blobUrl                        // upload — already full-res
```

### 4.6 Right column rendering

Replace the current `<div className="relative aspect-[2/3] ...">` block with:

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
      style={{ containerStyle: { position: "absolute", inset: 0 } }}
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

**Rationale for conditions:**
- `selectedImage === null` → show original poster `<img>` (fallback)
- `selectedImage !== null && phase !== "previewed" && phase !== "saving"` → show cropper (covers `ready`, `generating`)
- `phase === "previewed"` or `phase === "saving"` → show composite result (`previewUrl` → `<img>`)

`originalImageUrl` is the existing variable (`/api/asset-folders/{id}/posters/{title}/image`).

### 4.7 Preview mutation — canvas crop + inline upload

Replace `previewMutation.mutationFn` body:

```ts
mutationFn: async () => {
  // 1. Canvas-crop the selected image into a blob
  const blob = await cropImageToBlob(cropperSrc!, croppedAreaPixels!)

  // 2. Upload cropped blob through existing upload endpoint → get uploadKey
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

`cropperSrc` is always non-null when `selectedImage !== null`.

`croppedAreaPixels` is set by `onCropComplete` which fires when the cropper image finishes loading (`onMediaLoad`), not on first DOM render. On a slow connection the image may still be loading when the user clicks Generate Preview. The Generate Preview button must therefore also be disabled while `croppedAreaPixels === null`:

```tsx
disabled={selectedImage === null || croppedAreaPixels === null || phase === "generating" || phase === "saving"}
```

`toPayloadImage` helper is unchanged.

---

## 5. react-easy-crop package notes

- Package: `react-easy-crop` (MIT, ValentinH)
- `Point` and `Area` are exported from the package root (`export * from './types'` in `src/index.ts`)
- Default export is the `Cropper` component
- `onCropComplete(croppedArea: Area, croppedAreaPixels: Area)` — first arg = % ratios (0–100), second arg = pixel coordinates against natural image dimensions. We store and use the **second arg**.
- `onCropComplete` fires on every drag/zoom end **and when the image finishes loading** (`onMediaLoad`) → `croppedAreaPixels` is always non-null once the full-res image has loaded.
- Known modal animation issue: scaling animations on Dialog break cropper sizing. Our Dialog has no scale animation → safe.
- `style.containerStyle` must be `position: "absolute"` + `inset: 0` to fill the bounding `position: relative` wrapper.

---

## 6. Security

- The canvas crop runs entirely in the browser; no new server attack surface.
- The cropped blob is uploaded through the existing `/editor/upload` endpoint which already validates file type, size limit (20 MB), and generates a secure `_upload_*` key.
- `crossOrigin = "anonymous"` on the image element allows the TMDB CDN to serve the image for canvas use without tainting (TMDB sends permissive CORS headers for `/t/p/original` images).
- No changes to upload key validation or path traversal guards.

---

## 7. Non-goals / Deferred

- Zoom slider UI (mouse wheel / pinch works by default)
- Rotation and flip controls
- Crop persistence across dialog open/close
- Cropping logos
