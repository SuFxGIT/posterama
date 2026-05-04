# Template Value Overrides — Design Spec

**Date:** 2026-05-04  
**Status:** Approved, pending implementation

---

## Problem

When a media item has no TMDB match, `mediaItem` is `null` in `buildTemplateContext`. All metadata fields (`title`, `isSeason`, `seasonNumber`, `genre1`, etc.) default to `null`/`false`. Template steps that render title text or season labels produce nothing — the generated poster is missing all text.

Additionally, even for matched items, the TMDB data may be wrong or missing (e.g. wrong title, missing season name) with no way to correct it for rendering without modifying the DB.

---

## Solution

A **"Override values"** button in the poster editor opens a dialog where the user can view and edit the values that will be passed to the template engine for the current generate operation. Values are **ephemeral** — they apply only to the current preview/generate and are never persisted to the DB.

For matched items, dialog values patch on top of TMDB data (selective override). For unmatched items, the dialog provides the only source of metadata. `mediaType` is never exposed — it is auto-derived from the asset folder's `type` field.

---

## Data Flow

```
poster-editor-dialog
  → "Override values" button
    → MetadataOverridesDialog (pre-filled from TMDB or dirTitle)
      → user edits fields, confirms
        → overrides stored in editor state (metadataOverrides)
  → Generate button
    → POST /api/asset-folders/[id]/editor/preview
        { image, logo, templateId, title, seasonNumber, stepOverrides, metadataOverrides? }
      → posterComposite({ ..., metadataOverrides? })
        → buildTemplateContext({ ..., fallbackMediaType, metadataOverrides? })
          → build context from mediaItem/collection as normal
          → patch: apply non-null override fields on top
          → return final context
```

---

## Changes

### 1. `lib/template-context.ts`

**New type:**
```ts
export type MetadataOverrides = {
  title?: string | null
  year?: number | null
  tagline?: string | null
  genre1?: string | null
  genre2?: string | null
  certification?: string | null
  status?: string | null
  seasonNumber?: number | null
  seasonName?: string | null
  networkName?: string | null
}
```

**New params on `buildTemplateContext`:**
```ts
fallbackMediaType?: "movie" | "tv" | null  // derived from asset folder type
metadataOverrides?: MetadataOverrides
```

**Fallback logic** (when `mediaItem` is null and `collection` is null):
- `title` → `metadataOverrides?.title ?? null` (raw `dirTitle` passed by preview route, user may edit)
- `mediaType` / `isTv` / `isMovie` → derived from `fallbackMediaType`
- `seasonNumber` → `metadataOverrides?.seasonNumber ?? null`
- `isSeason` → `metadataOverrides?.seasonNumber != null`
- All other fields remain `null`/`false`

**Override patch** (applied after context is built, regardless of match status):  
For each field in `metadataOverrides`, if the value is not `null` and not `""`, overwrite the corresponding context key. Empty string = user cleared the field = treat as null, do not apply.

Override fields and their context keys:

| Override field | Context keys updated |
|---|---|
| `title` | `title` |
| `year` | `year` |
| `tagline` | `tagline` |
| `genre1` | `genre1`, `genreList[0]` |
| `genre2` | `genre2`, `genreList[1]` |
| `certification` | `certification` |
| `status` | `status`, `isEnded`, `isReturning`, `isCanceled` |
| `seasonNumber` | `seasonNumber`, `isSeason` |
| `seasonName` | `seasonName` |
| `networkName` | `networkName` |

`status` derived booleans follow the same logic as the main builder:
- `isEnded` = `status === "Ended"`
- `isReturning` = `status === "Returning Series"`
- `isCanceled` = `status === "Canceled"`

---

### 2. `lib/poster-composite.ts`

Add to `CompositeParams`:
```ts
fallbackMediaType?: "movie" | "tv" | null
metadataOverrides?: MetadataOverrides
```

Forward both to `buildTemplateContext`.

---

### 3. `app/api/asset-folders/[id]/editor/preview/route.ts`

**Body schema** — add new optional field:
```ts
metadataOverrides: z.object({
  title: z.string().optional(),
  year: z.number().int().optional(),
  tagline: z.string().optional(),
  genre1: z.string().optional(),
  genre2: z.string().optional(),
  certification: z.string().optional(),
  status: z.string().optional(),
  seasonNumber: z.number().int().min(0).optional(),
  seasonName: z.string().optional(),
  networkName: z.string().optional(),
}).optional()
```

**Pass to `posterComposite`:**
- `fallbackMediaType`: derived from `folder.type` (`"collection"` → `null`)
- `metadataOverrides`: forwarded from body as-is

The existing `title` param (required when `templateId` is set) continues to be used for the DB lookup of `posterMatches`. It is also forwarded as `metadataOverrides.title` pre-fill default when no override is provided — but the preview route does **not** merge these; `buildTemplateContext` handles the fallback logic.

---

### 4. `components/poster-editor-dialog.tsx`

**New state:**
```ts
const [metadataOverrides, setMetadataOverrides] = useState<MetadataOverrides | null>(null)
```

**New button** — "Override values" — placed in the toolbar next to the generate button. Always visible.

**On click:** opens `MetadataOverridesDialog`, passing current pre-fill values:

| Dialog field | Pre-fill source |
|---|---|
| Title | `info.media?.title ?? info.dirTitle` |
| Year | `info.media?.year ?? null` |
| Tagline | `info.media?.tagline ?? null` |
| Genre 1 | `info.media?.genre1 ?? null` |
| Genre 2 | `info.media?.genre2 ?? null` |
| Certification | `info.media?.certification ?? null` |
| Status | `info.media?.status ?? null` |
| Season number | current `selectedSeasonNumber` |
| Season name | resolved from `info.seasons` by `selectedSeasonNumber` |
| Network name | `info.media?.networkName ?? null` |

**On confirm:** `setMetadataOverrides(values)`. Empty string fields are normalised to `null` before storing.  
**On cancel:** dialog closes, `metadataOverrides` unchanged.

**Generate mutation:** if `metadataOverrides` is non-null, include it in the POST body. If null, omit (existing behaviour preserved exactly).

**Visual indicator:** when `metadataOverrides` is set, the "Override values" button shows a subtle active/filled state to indicate overrides are active. A clear/reset affordance (small ✕ or "Clear overrides") resets state to null.

---

### 5. `components/metadata-overrides-dialog.tsx` (new file)

A shadcn `Dialog` with a form. Fields are plain text `Input` components, `year` and `seasonNumber` use `type="number"`. No validation beyond basic type checks — these are creative overrides, not DB writes.

**Props:**
```ts
type Props = {
  open: boolean
  onClose: () => void
  onConfirm: (overrides: MetadataOverrides) => void
  initialValues: MetadataOverrides
}
```

Field layout (single column, scrollable if needed):
1. Title
2. Year
3. Season number
4. Season name
5. Status
6. Tagline
7. Genre 1
8. Genre 2
9. Certification
10. Network name

Footer: **Cancel** | **Apply overrides**

---

## What Does Not Change

- Save route — overrides are not persisted
- DB schema — no changes
- Matched items with no overrides — identical behaviour to today
- `cleanFolderTitle` utility — removed from scope; the raw `dirTitle` pre-fills the title field and the user cleans it manually in the dialog

---

## Edge Cases

| Case | Behaviour |
|---|---|
| No template selected | Override values button is disabled (no template = no rendering context needed) |
| User clears a pre-filled field | Empty string → treated as null → override not applied → TMDB value (or null) used |
| Unmatched item, no dialog opened | `title` and `seasonNumber` in context are null; template text steps produce empty output (same as today) |
| Collection item | `fallbackMediaType` = null; override fields still apply to collection context |
| Override `seasonNumber` set, `isSeason` becomes true | Template season steps will now fire |
