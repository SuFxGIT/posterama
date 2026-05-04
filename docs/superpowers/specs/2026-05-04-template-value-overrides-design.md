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
    → ValueOverridesDialog (pre-filled: existing overrides if set, else TMDB/dirTitle)
      → user edits fields, confirms
        → values normalised (empty string → null)
        → stored in editor state as metadataOverrides
  → Generate button
    → POST /api/asset-folders/[id]/editor/preview
        { image, logo, templateId, title, seasonNumber, stepOverrides, metadataOverrides? }
      → posterComposite({ ..., fallbackMediaType, metadataOverrides? })
        → buildTemplateContext({ ..., fallbackMediaType, metadataOverrides? })
          → build context from mediaItem/collection as normal
          → apply fallbackMediaType (only when mediaItem is null)
          → apply metadataOverrides patch (always, when present)
          → return final context
```

---

## Changes

### 1. `lib/template-context.ts`

**New exported type:**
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
fallbackMediaType?: "movie" | "tv" | null
metadataOverrides?: MetadataOverrides
```

**Two-phase context construction:**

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

`genreList` rebuild rule: after applying genre overrides, `genreList = [genre1, genre2].filter(Boolean)` using the final values of `genre1`/`genre2` in the context (mix of TMDB and overrides).

`status` derived booleans:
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

The existing `title` param continues to be used only for the `posterMatches` DB lookup. It does **not** flow into `metadataOverrides.title` on the server — if the user wants the folder name as the title, they set it via the dialog.

---

### 4. `components/poster-editor-dialog.tsx`

**New state:**
```ts
const [metadataOverrides, setMetadataOverrides] = useState<MetadataOverrides | null>(null)
```

**Reset behaviour:** When `selectedSeasonNumber` changes and `metadataOverrides` is non-null, only `seasonNumber` and `seasonName` within the overrides are updated to match the new selection (using the same derivation as first-open pre-fill). All other override fields are preserved. If `metadataOverrides` is null, season change has no effect on override state.

**New button** — **"Value overrides"** — placed in the toolbar next to the generate button. Always visible. Disabled when no `selectedTemplateId` is set (overrides have no effect without a template).

**Visual indicator:** when `metadataOverrides` is non-null, the button shows an active state (e.g. filled variant or badge). An ✕ icon button rendered immediately adjacent to the "Value overrides" button resets `metadataOverrides` to `null`. The ✕ button is only visible when `metadataOverrides` is non-null.

**On button click:** open `ValueOverridesDialog`. Pre-fill priority:
- If `metadataOverrides` is already set → pre-fill from current `metadataOverrides` (preserves edits across re-opens)
- Otherwise → pre-fill from TMDB/dirTitle (see table below)

| Field | First-open pre-fill source |
|---|---|
| Title | `info.media?.title ?? info.dirTitle` |
| Year | `info.media?.year ?? null` |
| Tagline | `info.media?.tagline ?? null` |
| Genre 1 | `info.media?.genres[0]?.name ?? null` |
| Genre 2 | `info.media?.genres[1]?.name ?? null` |
| Certification | `info.media?.certification ?? null` |
| Status | `info.media?.status ?? null` |
| Season number | current `selectedSeasonNumber` |
| Season name | `info.seasons.find(s => s.seasonNumber === selectedSeasonNumber)?.name ?? null` |
| Network name | `info.media?.networks[0]?.name ?? null` |

`info.media.genres` is `{ id: number; name: string }[]` (already parsed by the info route). `info.media.networks` is `{ id: number; name: string }[]`.

**On confirm:** normalise values — empty strings become `null`, then strip all null-valued fields from the object — then call `setMetadataOverrides(normalised)`. The resulting object contains only fields the user actively set to a non-empty value. When all fields are cleared, the result is `{}` (empty object), which is treated the same as `null` (no overrides active); reset to `null` in this case.

**Before sending in the POST body:** the stored `metadataOverrides` object is already stripped of null fields (normalised at confirm time), so it can be included in the body as-is. The Zod schema uses `.optional()` (not `.nullable().optional()`) — null values must never appear in the sent object.  
**On cancel:** dialog closes, `metadataOverrides` unchanged.

**Generate mutation:** include `metadataOverrides` in POST body when non-null. When null, omit entirely (existing behaviour preserved exactly).

---

### 5. `components/value-overrides-dialog.tsx` (new file)

A shadcn `Dialog` with a controlled form. Fields use `Input` components. `year` and `seasonNumber` use `type="number"` inputs with `min={0}`. No further validation — these are creative overrides, not DB writes.

**Props:**
```ts
type Props = {
  open: boolean
  onClose: () => void
  onConfirm: (overrides: MetadataOverrides) => void
  initialValues: MetadataOverrides
}
```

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

## What Does Not Change

- Save route — overrides are not persisted
- DB schema — no changes
- Matched items with no overrides — identical behaviour to today
- The existing `title` / `seasonNumber` body params — unchanged role (DB lookup, validation)

---

## Edge Cases

| Case | Behaviour |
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
| Dialog re-opened with active overrides | Pre-fills from current `metadataOverrides`, not from TMDB |
