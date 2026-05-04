# Template Value Overrides — Design Spec

**Date:** 2026-05-04  
**Status:** Approved, pending implementation

---

## Problem

When a media item has no TMDB match, `mediaItem` is `null` in `buildTemplateContext`. All metadata fields (`title`, `isSeason`, `seasonNumber`, `genre1`, etc.) default to `null`/`false`. Template steps that render title text or season labels produce nothing — the generated poster is missing all text.

Additionally, even for matched items, the TMDB data may be wrong or missing (e.g. wrong title, missing season name) with no way to correct it for rendering without modifying the DB.

---

## Solution

A **"Value overrides"** button in the poster editor opens a dialog where the user can view and edit the values passed to the template engine for the current generate. Overrides are **ephemeral** — they apply to the current preview/generate only and are never persisted to the DB.

For matched items, dialog values patch on top of TMDB data (selective override — TMDB fields not covered by the dialog are unaffected). For unmatched items, the dialog is the only source of metadata.

`mediaType` is never exposed in the dialog — it is auto-derived from the asset folder's `type` field and applied automatically for unmatched items.

---

## Data Flow

```
poster-editor-dialog
  → "Value overrides" button
    → ValueOverridesDialog (pre-filled per-field: active override value or TMDB/dirTitle fallback)
      → user edits fields, confirms
        → empty/blank fields omitted; only non-empty fields kept in result object (no null values)
        → result stored in editor state as metadataOverrides
  → Generate button
    → POST /api/asset-folders/[id]/editor/preview
        { image, logo, templateId, title, seasonNumber, stepOverrides, metadataOverrides? }
      → posterComposite({ ..., fallbackMediaType, metadataOverrides? })
        → buildTemplateContext({ ..., fallbackMediaType, metadataOverrides? })
          → build context from mediaItem/collection as normal
          → apply fallbackMediaType (only when mediaItem is null AND collection is null)
          → apply metadataOverrides patch (always, when present)
          → return final context
```

---

## Changes

### 1. `lib/template-context.ts`

**New exported type:**
```ts
export type MetadataOverrides = {
  title?: string
  year?: number
  tagline?: string
  genre1?: string
  genre2?: string
  certification?: string
  status?: string
  seasonNumber?: number
  seasonName?: string
  networkName?: string
}
```

All fields are optional and non-nullable. The object never contains null values — absent fields are omitted entirely. This matches the Zod schema on the server (`.optional()`, not `.nullable()`).

**New params on `buildTemplateContext`:**
```ts
fallbackMediaType?: "movie" | "tv" | null
metadataOverrides?: MetadataOverrides
```

**Three-phase context construction:**

> **Implementation note — restructuring required:** The current `buildTemplateContext` function has three early `return` statements (collection path, nullMetadata path, mediaItem path). Phases 2 and 3 must run after whichever path built the base context. The implementation must restructure these early returns into a single-exit form: build the base context into a `let ctx: TemplateContext = { ... }` variable (no `return` inside the three branches), then apply Phase 2, then apply Phase 3, then `return ctx`.

**Phase 1 — build base context** (existing logic, unchanged):
- If `collection` is non-null → collection context (title, tmdbId, isCollection, collectionMemberCount)
- If `mediaItem` is non-null → full TMDB context
- Otherwise → nullMetadata

**Phase 2 — apply fallbackMediaType** (only when `mediaItem` is null and `collection` is null):
```ts
if (fallbackMediaType != null) {
  ctx.mediaType = fallbackMediaType
  ctx.isTv = fallbackMediaType === "tv"
  ctx.isMovie = fallbackMediaType === "movie"
}
```
This is automatic — no dialog interaction required.

**Phase 3 — apply metadataOverrides patch** (only when `metadataOverrides` is provided, i.e. the parameter is not `undefined`; applied regardless of match status):

Null fields within `metadataOverrides` mean "no override for this field" — null fields are stripped from the object before it is sent from the client, so they will never be present in the object that arrives here. Each field present in the object is non-null and should be applied:

| Override field | Context keys updated |
|---|---|
| `title` | `title` |
| `year` | `year` |
| `tagline` | `tagline` |
| `genre1` | `genre1` |
| `genre2` | `genre2` |
| `genre1` or `genre2` changed | `genreList` rebuilt from resulting `genre1`/`genre2` |
| `certification` | `certification` |
| `status` | `status`, `isEnded`, `isReturning`, `isCanceled` |
| `seasonNumber` | `seasonNumber`, `isSeason` (`true` when seasonNumber != null) |
| `seasonName` | `seasonName` |
| `networkName` | `networkName` |

`genreList` rebuild rule: whenever `genre1` or `genre2` is overridden, rebuild genreList after both overrides have been applied: read the final `ctx.genre1` and `ctx.genre2` values (which may be a mix of TMDB-sourced and overridden) and compute `genreList = [ctx.genre1, ctx.genre2].filter(Boolean)`. Do not rebuild genreList if neither `genre1` nor `genre2` is present in `metadataOverrides`.

`status` derived booleans:
- `isEnded` = `status === "Ended"`
- `isReturning` = `status === "Returning Series"`
- `isCanceled` = `status === "Canceled"`

---

### 2. `lib/poster-composite.ts`

Add `type { MetadataOverrides }` to the existing import from `@/lib/template-context`:
```ts
import { buildTemplateContext, type MetadataOverrides } from "@/lib/template-context"
```

Add to `CompositeParams`:
```ts
fallbackMediaType?: "movie" | "tv" | null
metadataOverrides?: MetadataOverrides
```

Both forwarded directly to `buildTemplateContext`. No other logic changes.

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
- `fallbackMediaType`: `folder.type === "collection" ? null : folder.type` (i.e. `"movie"` or `"tv"` or `null`)
- `metadataOverrides`: forwarded from body as-is (no server-side normalisation needed — client normalises before sending)

The updated `posterComposite` call must destructure and forward the two new params:
```ts
await posterComposite({
  // ...existing params unchanged...
  fallbackMediaType: folder.type === "collection" ? null : folder.type,
  metadataOverrides,
})
```

The existing `title` param continues to be used only for the `posterMatches` DB lookup. It does **not** flow into `metadataOverrides.title` on the server — if the user wants the folder name as the title, they set it via the dialog.

---

### 4. `components/poster-editor-dialog.tsx`

**New state:**
```ts
const [metadataOverrides, setMetadataOverrides] = useState<MetadataOverrides | null>(null)
const [overridesDialogOpen, setOverridesDialogOpen] = useState(false)
const [overrideInitialValues, setOverrideInitialValues] = useState<MetadataOverrides>({})
```

`MetadataOverrides` is imported as a type from `@/lib/template-context`.

**Reset on close / title change:** `metadataOverrides` must be reset to `null` in the same effects that currently reset `selectedSeasonNumber`:
- In the `useEffect([open])` effect that runs when the dialog closes (`!open`): also call `setMetadataOverrides(null)`.
- In the `useEffect([dirTitle])` effect that resets selection when the user switches to a different poster: also call `setMetadataOverrides(null)`.

This prevents overrides from one poster leaking into another.

**Season change effect:** When `selectedSeasonNumber` changes and `metadataOverrides` is non-null, update only `seasonNumber` and `seasonName` within the overrides:
- If the new `selectedSeasonNumber` is **non-null**: set `seasonNumber` to the new value; set `seasonName` to `info?.seasons.find(s => s.seasonNumber === selectedSeasonNumber)?.name ?? null` — if the derived name is null, **remove** `seasonName` from the overrides object entirely (do not store null).
- If the new `selectedSeasonNumber` is **null** (user switched to "Show poster"): **remove** both `seasonNumber` and `seasonName` from the overrides object entirely.
- In both sub-cases, if the resulting object is empty (`{}`), reset `metadataOverrides` to `null`.
- All other override fields are preserved.
- If `metadataOverrides` is `null`, this effect is a no-op.

**New button** — **"Value overrides"** — placed in the toolbar next to the generate button. Always visible. Disabled when no `selectedTemplateId` is set (overrides have no effect without a template).

**Visual indicator:** when `metadataOverrides` is non-null, the button shows an active state (e.g. filled variant or badge). An ✕ icon button rendered immediately adjacent to the "Value overrides" button resets `metadataOverrides` to `null`. The ✕ button is only visible when `metadataOverrides` is non-null.

**On button click:** compute `overrideInitialValues` per-field in the click handler (not at render time — this ensures the snapshot is taken at the moment of click), then open the dialog:
```ts
function openOverridesDialog() {
  setOverrideInitialValues({
    ...(metadataOverrides?.title  !== undefined ? { title:       metadataOverrides.title }       : info?.media?.title    ? { title:       info.media.title }    : info ? { title: info.dirTitle } : {}),
    ...(metadataOverrides?.year   !== undefined ? { year:        metadataOverrides.year }        : info?.media?.year    != null ? { year: info.media.year } : {}),
    // ...same pattern for all 10 fields
  })
  setOverridesDialogOpen(true)
}
```

For brevity, the full per-field merge logic uses this rule for every field:
- If `metadataOverrides` has the field set (not `undefined`) → use that value
- Else use the TMDB/dirTitle fallback from the table below (omit the field entirely if the fallback is also null)

| Field | TMDB/dirTitle fallback |
|---|---|
| `title` | `info.media?.title ?? info.dirTitle` (always present — `info.dirTitle` is always a string) |
| `year` | `info.media?.year` (omit if null) |
| `tagline` | `info.media?.tagline` (omit if null) |
| `genre1` | `info.media?.genres[0]?.name` (omit if null) |
| `genre2` | `info.media?.genres[1]?.name` (omit if null) |
| `certification` | `info.media?.certification` (omit if null) |
| `status` | `info.media?.status` (omit if null) |
| `seasonNumber` | current `selectedSeasonNumber` (omit if null) |
| `seasonName` | `info.seasons.find(s => s.seasonNumber === selectedSeasonNumber)?.name` (omit if null) |
| `networkName` | `info.media?.networks[0]?.name` (omit if null) |

**On confirm:** `ValueOverridesDialog` delivers already-normalised values via its `onConfirm` callback (normalisation happens inside the dialog — see Section 5). The parent's `onConfirm` handler (in the `<ValueOverridesDialog>` mount above) calls `setMetadataOverrides(values)` if the values object is non-empty, or `setMetadataOverrides(null)` if it is empty (`{}`).

**Before sending in the POST body:** the stored `metadataOverrides` object is already stripped of null fields (normalised at confirm time inside the dialog), so it can be included in the body as-is. The Zod schema uses `.optional()` — null values must never appear in the sent object.

**Rendering:** Mount `<ValueOverridesDialog>` inside the `PosterEditorDialog` JSX (alongside the existing `<Dialog>` wrapper), wired to the new state:
```tsx
<ValueOverridesDialog
  open={overridesDialogOpen}
  onClose={() => setOverridesDialogOpen(false)}
  onConfirm={(values) => {
    setMetadataOverrides(Object.keys(values).length > 0 ? values : null)
    setOverridesDialogOpen(false)
  }}
  initialValues={overrideInitialValues}
/>
```

**On cancel:** user clicks Cancel inside `ValueOverridesDialog` → it calls `onClose()` → `setOverridesDialogOpen(false)`, `metadataOverrides` unchanged.

**Generate mutation:** include `metadataOverrides` in POST body when non-null. When null, omit entirely (existing behaviour preserved exactly).

**Preview staleness:** Add a `useEffect([metadataOverrides, clearPreviewIfPreviewed])` — same pattern as the effects watching `selectedImage`, `selectedLogo`, and `selectedSeasonNumber` — that calls `clearPreviewIfPreviewed()` whenever `metadataOverrides` changes. This ensures that if a preview was generated with overrides A and the user then applies overrides B (or clears them), the stale preview is discarded.

---

### 5. `components/value-overrides-dialog.tsx` (new file)

A shadcn `Dialog` with a controlled form. Fields use `Input` components. No react-hook-form — use a single `useState` object that stores all field values as strings for simple two-way binding. No further validation — these are creative overrides, not DB writes.

**Props:**
```ts
type Props = {
  open: boolean
  onClose: () => void
  onConfirm: (overrides: MetadataOverrides) => void
  initialValues: MetadataOverrides
}
```

`MetadataOverrides` is imported as a type from `@/lib/template-context`.

**Internal form state:** a single `useState` object with all fields stored as strings:
```ts
const [fields, setFields] = useState<Record<string, string>>({})
```

Initialise from `initialValues` when the dialog opens — synchronise via `useEffect` that runs when `open` becomes `true`:
```ts
useEffect(() => {
  if (!open) return
  setFields({
    title:        initialValues.title        ?? "",
    year:         initialValues.year         != null ? String(initialValues.year) : "",
    tagline:      initialValues.tagline      ?? "",
    genre1:       initialValues.genre1       ?? "",
    genre2:       initialValues.genre2       ?? "",
    certification: initialValues.certification ?? "",
    status:       initialValues.status       ?? "",
    seasonNumber: initialValues.seasonNumber != null ? String(initialValues.seasonNumber) : "",
    seasonName:   initialValues.seasonName   ?? "",
    networkName:  initialValues.networkName  ?? "",
  })
}, [open]) // initialValues intentionally excluded — snapshot is taken from parent on open
```

**Number inputs:** `year` and `seasonNumber` use `type="number"` inputs with `min={0}`. On confirm, parse with `parseInt(value, 10)` — if the result is `NaN` or the field is empty, treat the field as absent (omit from the result object).

**On "Apply overrides" click (inside the dialog):**
1. For each string field: if the trimmed value is `""`, the field is absent; otherwise the value is the trimmed string.
2. For each numeric field (`year`, `seasonNumber`): parse with `parseInt(value, 10)`; if NaN or empty string, field is absent; otherwise the parsed integer.
3. Build the `MetadataOverrides` result object containing only present (non-absent) fields. The result object has no null values — absent fields are simply not included.
4. Call `onConfirm(result)`, then call `onClose()`.

Field layout (single column):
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

### 6. `lib/__tests__/template-context.test.ts`

Extend the existing test file with new cases covering:
- `fallbackMediaType` applied when `mediaItem` is null and `collection` is null (sets `isTv`/`isMovie`/`mediaType`)
- `fallbackMediaType` NOT applied when `mediaItem` is non-null (matched item takes precedence)
- `fallbackMediaType` NOT applied when `collection` is non-null
- `metadataOverrides.title` patches `title` on all three base paths
- `metadataOverrides.status` updates `isEnded`/`isReturning`/`isCanceled` derived booleans
- `metadataOverrides.genre1` alone → `genreList` rebuilt correctly with existing `genre2`
- `metadataOverrides.seasonNumber` sets `isSeason = true`
- `metadataOverrides` absent (parameter `undefined`) → context unchanged

---

## What Does Not Change

- Save route — overrides are not persisted
- DB schema — no changes
- Matched items with no overrides — identical behaviour to today
- The existing `title` / `seasonNumber` body params — unchanged role (DB lookup, validation)

---

## Required Behaviours for Non-Obvious Cases

All rows below are **requirements that must be implemented**. Each maps back to a section above. This is not a gap list.

| Case | Required behaviour |
|---|---|
| No template selected | "Value overrides" button is disabled |
| User clears a pre-filled field | Empty string → normalised to `null` at confirm → override not applied → TMDB value (or null) used |
| Unmatched item, dialog not opened | Only `fallbackMediaType` is auto-applied; `title` and all other fields remain null |
| Unmatched item, dialog opened | User sets title/season/etc manually; these are the only metadata the template sees |
| Matched item, dialog opened | TMDB base context, overrides patched on top; fields not in the dialog (voteAverage, overview, etc.) unaffected |
| Collection item | `fallbackMediaType = null` (no auto mediaType); override fields still apply to collection context |
| Season dropdown changes, overrides active | `seasonNumber` and `seasonName` in overrides updated to new selection; all other override fields preserved |
| Season dropdown changes, no overrides | No effect on override state |
| `seasonNumber` override set | `isSeason` becomes `true`; season text steps in template will fire |
| Dialog re-opened with active overrides | Pre-fills per-field: `metadataOverrides?.field ?? tmdbFallback` for each field |
| Overrides changed after preview generated | `clearPreviewIfPreviewed()` fires (via `useEffect([metadataOverrides])`); stale preview discarded |
| Overrides cleared via ✕ after preview generated | Same — `metadataOverrides` becomes `null`, effect fires, preview cleared |
