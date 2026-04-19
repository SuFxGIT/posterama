# Template Engine — Design Spec

## 1. Overview

A file-based template engine that lets users create custom ImageMagick poster generation pipelines. Templates are YAML files stored in `/config/templates/`, have full access to DB metadata via a rich expression language (`jexl`), and are selectable per-generation in the Poster Editor dialog.

---

## 2. Scope

### In scope
- Template storage format: `/config/templates/<TemplateId>/template.yml` + `resources/`
- `lib/template-loader.ts` — reads, validates (zod), and returns templates (no caching)
- `lib/template-context.ts` — builds flat context object from `MediaItem` + engine vars
- `lib/template-engine.ts` — evaluates variables, conditions, and interpolates args
- `GET /api/templates` — lists discovered templates (id, name, description)
- `posterComposite()` extended with optional `templateId` + context params
- Preview route extended to fetch `MediaItem` or `PlexCollection`, build context, pass `templateId` to composite
- Editor dialog: template dropdown above Generate Preview button

### Out of scope
- Templates page UI ✅ implemented in separate spec (templates-page-repos)
- Per-folder default template
- Bulk template application
- Template validation UI / error reporting in the browser beyond toast errors
- Editor UI for per-step overrides (deferred — infrastructure is wired, see §9 and §12)

---

## 3. File Map

| File | Status | Notes |
|------|--------|-------|
| `lib/template-loader.ts` | **Modify** — add full `variableSchema` | Currently uses `z.unknown()` placeholder for variables |
| `lib/template-context.ts` | **Create** | New file |
| `lib/template-engine.ts` | **Create** | New file |
| `lib/constants.ts` | ✅ Done | `TEMPLATES_DIR`, `TEMPLATES_LOCAL_DIR`, `TEMPLATES_REPOS_DIR` all present |
| `lib/poster-composite.ts` | **Modify** | Extend `CompositeParams`, delegate to engine when `templateId` set |
| `app/api/templates/route.ts` | ✅ Done | `GET` list of discovered templates |
| `app/api/templates/[id]/route.ts` | **Modify** — add `GET` handler | Currently only has `DELETE`; add `GET` per §11b |
| `app/api/templates/[id]/thumb/route.ts` | ✅ Done | `GET` thumbnail; uses `[id]` + `decodeURIComponent` |
| `app/api/templates/[id]/copy-to-local/route.ts` | ✅ Done | `POST` copy repo → local; uses `[id]` + `decodeURIComponent` |
| `app/api/asset-folders/[id]/editor/preview/route.ts` | **Modify** | Extend body schema; fetch MediaItem/PlexCollection; pass templateId to composite |
| `components/ui/poster-thumb.tsx` | **Create** | Extract `PosterThumb` from `dialog-search.tsx` into a shared component; add internal `errored` state (`<img onError>`) for 404 fallback |
| `components/dialog-search.tsx` | **Modify** | Replace internal `PosterThumb` with import from `components/ui/poster-thumb.tsx`; keep `PosterResultRow` local |
| `components/poster-editor-dialog.tsx` | **Modify** | Combobox template selector (`Popover` + `Command`), pass `templateId` in preview POST |
| `package.json` | **Modify** | Add `jexl` (ships its own types), `number-to-words` + `@types/number-to-words` |

> **Route naming note:** The templates-page-repos implementation used `[id]` segments with `decodeURIComponent` instead of Next.js catch-all `[...id]` segments. All engine spec routes referencing `[...id]` should be understood as the existing `[id]` + `decodeURIComponent` pattern.

---

## 4. Template Storage Format

```
/config/templates/
  local/                          ← user-managed
    MyTemplate/
      template.yml
      resources/
        fonts/
          MyFont.otf
        overlays/
          gradient.png
  repos/                          ← managed by app (clone/pull)
    owner/
      single-template-repo/
        .git/
        template.yml              ← ID: repos/owner/single-template-repo
        resources/
      multi-template-repo/
        .git/
        DarkMatte/
          template.yml            ← ID: repos/owner/multi-template-repo/DarkMatte
          resources/
```

Template ID format: `local/<name>` or `repos/<owner>/<repo>` (single-template repo) or `repos/<owner>/<repo>/<template>` (multi-template repo). Validated against `TEMPLATE_ID_REGEX` before any file I/O. Arbitrary nesting inside `resources/` is allowed. The app scans at request time — no restart required.

---

## 5. `template.yml` Format

```yaml
name: "My Template"
description: "Short description shown in the editor dropdown"
version: "1.0"
author: "optional"

# Optional derived variables — evaluated before steps
variables:
  statusColor:
    type: map
    source: "status"              # jexl expression — result used as map key
    mappings:
      "Returning Series": "#00FF00"
      "Ended": "#FF0000"
      "Canceled": "#FF0000"
      "In Production": "#FFA500"
    default: "#FFFF00"

  ratingLabel:
    type: expr
    value: "'★ ' + voteAverageRounded + '/10'"

  # prefix example: resolve a file path from metadata in one variable
  overlayPath:
    type: map
    source: "status"
    prefix: "{{templateResources}}/overlays/"
    mappings:
      "Returning Series": "border-green.png"
      "Ended": "border-red.png"
      "Canceled": "border-red.png"
    default: "border-yellow.png"
  # resolves to e.g. "/config/templates/MyTemplate/resources/overlays/border-green.png"

# Advanced: skip auto base normalization (resize+crop to 1000x1500).
# Use when building from a blank canvas (e.g. starting with -size 1000x1500 xc:black).
# Omit or set to false to use the default base normalization.
# skipBaseNormalization: true

# Steps — each produces a flat list of IM args appended to the command
# The engine automatically resizes and crops the base image to posterWidth x posterHeight
# before any steps run (unless skipBaseNormalization is true). Steps start from a normalized canvas.
steps:
  - name: "Add gradient overlay"
    args:
      - "{{templateResources}}/overlays/gradient.png"
      - "-composite"

  - name: "Add status border"
    condition: "status != null"
    args:
      - "-stroke"
      - "{{statusColor}}"
      - "-strokewidth"
      - "9"
      - "-fill"
      - "none"
      - "-draw"
      - "rectangle 40,40 960,1460"

  - name: "Add rating badge"
    condition: "voteAverage != null and voteAverage >= 7"
    args:
      - "-gravity"
      - "northeast"
      - "-stroke"
      - "none"
      - "-strokewidth"
      - "0"
      - "-fill"
      - "white"
      - "-pointsize"
      - "40"
      - "-annotate"
      - "+60+60"
      - "{{ratingLabel}}"

  - name: "Add logo"
    condition: "hasLogo"
    args:
      - "("
      - "{{logoPath}}"
      - "-resize"
      - "700x300"
      - ")"
      - "-gravity"
      - "south"
      - "-geometry"
      - "+0+100"
      - "-composite"

  - name: "Add season count label"
    condition: "isTv and seasonCount != null and !isSeason"
    args:
      - "-font"
      - "{{templateResources}}/fonts/MyFont.otf"
      - "-gravity"
      - "south"
      - "-stroke"
      - "none"
      - "-strokewidth"
      - "0"
      - "-fill"
      - "white"
      - "-pointsize"
      - "45"
      - "-annotate"
      - "+0+50"
      - "{{seasonCount}} Seasons"

  - name: "Season name label"
    condition: "isSeason and seasonName != null"
    args:
      - "-font"
      - "{{templateResources}}/fonts/MyFont.otf"
      - "-gravity"
      - "south"
      - "-stroke"
      - "none"
      - "-strokewidth"
      - "0"
      - "-fill"
      - "white"
      - "-pointsize"
      - "45"
      - "-annotate"
      - "+0+50"
      - "{{seasonName}}"
```

### Zod schema (enforced by loader)

The full schema lives in `lib/template-loader.ts`. The `variables` field currently uses `z.unknown()` as a placeholder — the engine spec implementation must replace it with the `variableSchema` discriminated union below. Do **not** duplicate this schema in `template-engine.ts`.

```ts
// Replace the z.unknown() placeholder in lib/template-loader.ts:
const variableSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("map"),
    source: z.string(),
    mappings: z.record(z.string()),
    default: z.string(),
    prefix: z.string().optional(),  // prepended to resolved value (including default); supports {{expr}} interpolation
  }),
  z.object({
    type: z.literal("expr"),
    value: z.string(),
  }),
])

const stepSchema = z.object({
  name: z.string(),
  condition: z.string().optional(),
  args: z.array(z.string()).min(1),  // empty args arrays are a validation error
})

const templateSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  version: z.string().optional(),
  author: z.string().optional(),
  skipBaseNormalization: z.boolean().optional(),  // see section 9
  variables: z.record(z.string(), variableSchema).optional(),  // replaces z.record(z.string(), z.unknown())
  steps: z.array(stepSchema).refine(
    (steps) => new Set(steps.map((s) => s.name)).size === steps.length,
    { message: "Step names must be unique (required for stepOverrides to work correctly)" }
  ),
})
```

---

## 6. `lib/constants.ts` — ✅ Done

All three constants are already present:

```ts
export const TEMPLATES_DIR = process.env.TEMPLATES_PATH ?? "/config/templates"
export const TEMPLATES_LOCAL_DIR = join(TEMPLATES_DIR, "local")
export const TEMPLATES_REPOS_DIR = join(TEMPLATES_DIR, "repos")
```

---

## 7. `lib/template-loader.ts` — Modify (add variableSchema)

File exists. Reads `<TEMPLATES_DIR>/<id>/template.yml`, parses YAML (`js-yaml`), validates with zod, returns a typed `Template`.

Exported API (already implemented):
```ts
export const TEMPLATE_ID_REGEX = /^(local\/[\w-]+|repos\/[\w-]+\/[\w-]+(\/[\w-]+)?)$/
export async function loadTemplate(id: string): Promise<Template>
export async function listTemplates(): Promise<TemplateEntry[]>
```

`listTemplates()` scans `TEMPLATES_LOCAL_DIR` and `TEMPLATES_REPOS_DIR`. Local templates: `local/<name>`. Repo templates: 3-level scan — `repos/<owner>/<repo>` (single-template) or `repos/<owner>/<repo>/<template>` (multi-template). On load failure: caught, logged, included as `{ id, name: id, error: <message> }`.

**Pending modification:** Replace `variables: z.record(z.unknown()).optional()` with the full `variableSchema` discriminated union (see §5). The `Template` type will automatically reflect the narrowed variable types via zod inference.

Security: `TEMPLATE_ID_REGEX` enforced before any file I/O — rejects path separators outside the expected `local/` or `repos/` structure.

Caching: templates are **not cached** — each `loadTemplate` call reads fresh from disk.

---

## 8. `lib/template-context.ts`

Builds the context object passed to the engine. Two sources:

### Engine-provided vars (always present)
```ts
{
  logoPath: string | null  // absolute path to logo temp file, or null — only use inside a hasLogo-gated step
  posterWidth: 1000
  posterHeight: 1500
  templateResources: string    // absolute path to <TEMPLATES_DIR>/<id>/resources
  hasLogo: boolean
}
```

> `posterPath` is used internally by the engine for base normalization and is not exposed to templates.

### DB metadata vars (null when unmatched)
All fields from `MediaItem` are included directly. Additionally these convenience/derived vars:

```ts
{
  // Parsed from JSON fields on MediaItem — see DB schema for raw shapes
  genreList: string[]          // mapped from genres JSON ({id,name}[]) → name strings; e.g. ["Action", "Drama"]
  genre1: string | null        // genreList[0] or null
  genre2: string | null        // genreList[1] or null
  networkName: string | null   // networks JSON ({id,name,logo_path}[]) → networks[0].name or null
  seasonList: SeasonSummary[]  // seasons JSON ({season_number,episode_count,air_date,name}[]) mapped to camelCase — shape: { seasonNumber: number; name: string; episodeCount: number }

  // Convenience booleans (MediaItem.inProduction is stored as 0|1 integer — context builder converts to boolean)
  isTv: boolean
  isMovie: boolean
  isCollection: boolean        // true when generating a Plex collection poster; isTv/isMovie are false
  isEnded: boolean
  isReturning: boolean
  isCanceled: boolean
  isInProduction: boolean

  // Convenience computed vars
  // Note: `year` is NOT a derived var — it is included directly from MediaItem as an integer column.
  // `{{year}}` coerces to string at interpolation time. The `firstAirDate|year` transform is also available
  // if a date-based extraction is needed for TV.
  voteAverageRounded: number | null // voteAverage rounded to 1 decimal place (Math.round(x * 10) / 10), e.g. 7.8; null when unmatched

  // Aliases
  seasonCount: number | null   // alias for numberOfSeasons
  episodeCount: number | null  // alias for numberOfEpisodes

  // Season context (null when generating a show-level poster)
  seasonNumber: number | null      // e.g. 1, 2, 3
  seasonName: string | null        // e.g. "Season 1", "Specials"
  seasonEpisodeCount: number | null // episode count for this specific season
  isSeason: boolean                // true when generating a season poster

  // Collection context (null when not a collection poster)
  collectionMemberCount: number | null // number of items in the Plex collection
}
```

When `MediaItem` is null and `PlexCollection` is null (fully unmatched), all metadata vars are `null` / `false` / `[]`.

> **Universal vars:** `title` is populated from whichever source is active — `MediaItem.title` for movies/TV, `PlexCollection.title` for collections. Template authors always use `{{title}}` regardless of type. For season posters, `title` is the show name; `seasonName` is the TMDB-supplied season label (may be a specific name like "Stranger Things 4" or "The Final Chapter" rather than a generic "Season N"). Use `seasonNumber|words` or `seasonNumber|ordinal` when a consistent numeric format is needed.

```ts
export type TemplateContext = Record<string, unknown>
```

Function signature:
```ts
export function buildTemplateContext(params: {
  templateDir: string              // absolute path to <TEMPLATES_DIR>/<id> — caller resolves this
  mediaItem: MediaItem | null
  collection: PlexCollection | null    // mutually exclusive with mediaItem — at most one is non-null
  logoPath: string | null
  seasonNumber?: number | null         // provided when generating a season poster
  collectionMemberCount?: number | null // queried by caller from collectionMembers table
}): TemplateContext
```

---

## 9. `lib/template-engine.ts`

Takes a loaded `Template`, `TemplateContext`, and `posterPath` (absolute path to the resolved base image), returns `string[]` of IM args (excluding `-quality 95 -strip <outPath>`, which the caller appends).

```ts
export function runTemplate(
  template: Template,
  context: TemplateContext,
  posterPath: string,
  stepOverrides?: Record<string, boolean>  // step name → force on (true) or force off (false)
): string[]
```

### Process

1. **Normalize base image** — unless `skipBaseNormalization: true` is set in the template, the engine prepends these fixed IM args:
   ```
   <posterPath> -resize 1000x1500^ -gravity center -extent 1000x1500 +repage
   ```
   When `skipBaseNormalization` is true, `posterPath` is not prepended and steps begin from a blank state — the template is responsible for establishing the canvas (e.g. `-size 1000x1500 xc:black`). `posterPath` is always internal and never exposed to template authors. Note: `posterComposite` still downloads the user-selected image to a temp file regardless — it is simply unused when `skipBaseNormalization` is true.
2. **Resolve variables** — evaluate each variable in YAML insertion order:
   - `map`: evaluate `source` as jexl expression → use result as key into `mappings` → if key not found (including when `source` evaluates to `null`) → fall back to `default`. If `prefix` is set, interpolate it (same `{{expr}}` rules as step args) then prepend to the resolved value
   - `expr`: evaluate `value` as jexl expression → stored as its **native type** (number, boolean, string, array). Coercion to string only happens at `{{...}}` interpolation time, so the variable remains usable in conditions with correct type semantics (e.g. `score > 70` does numeric comparison, not string comparison)
   - If any variable's expression throws, the variable resolves to `null`, the error is logged, and evaluation continues
   - Each resolved variable is added to the context immediately — later variables may reference earlier ones by name, but not ones defined later in the block
3. **For each step:**
   a. If `stepOverrides[step.name]` is defined: use that boolean directly (skip condition evaluation entirely)
   b. Else if `condition` present: evaluate as jexl boolean expression. If falsy → skip step entirely.
   c. For each arg string: replace all `{{expr}}` occurrences — evaluate `expr` as jexl, coerce result to string
   d. Append resolved args to output array
4. Return flat `string[]`

### ImageMagick settings state

ImageMagick settings (`-gravity`, `-fill`, `-stroke`, `-strokewidth`, `-font`, `-pointsize`, etc.) are sticky — set in one step, they persist into all subsequent steps in the same command. The engine makes no attempt to reset state between steps.

**Template authors are responsible for explicitly setting every setting a step depends on.** Never assume a previous step has left settings in a known state. A step that draws text should always set `-gravity`, `-fill`, `-font`, `-pointsize` itself, even if a previous step set the same values.

### `{{...}}` interpolation

Simple regex: `/\{\{(.+?)\}\}/g`. Each match's inner expression is evaluated with jexl. Result coerced to string with these rules:
- `null` or `undefined` → empty string `""` (never the literal string `"null"`)
- numbers and booleans → their string representation
- arrays → elements joined with `','` (same as JS `Array.prototype.toString()`); prefer the `join(sep)` transform for display use
- If jexl throws, the step is skipped and the error is logged (not fatal)

### jexl context

All `TemplateContext` fields are available as top-level variables. Resolved `variables` block results are merged in before step evaluation.

### Registered jexl transforms

The engine registers the following transforms before evaluation. Authors use them with jexl pipe syntax: `value|transform` or `value|transform(arg)`.

| Transform | Usage | Notes |
|-----------|-------|-------|
| `upper` | `title\|upper` | Uppercases a string |
| `lower` | `title\|lower` | Lowercases a string |
| `trim` | `title\|trim` | Strips leading/trailing whitespace |
| `truncate(N)` | `overview\|truncate(120)` | Caps string at N chars, appends `…` if truncated |
| `round` | `voteAverage\|round` | Rounds to nearest integer |
| `floor` | `voteAverage\|floor` | Floors to integer |
| `ceil` | `voteAverage\|ceil` | Ceils to integer |
| `abs` | `someNumber\|abs` | Absolute value |
| `default(x)` | `title\|default('Unknown')` | Returns `x` if value is `null`, `undefined`, or `''` |
| `year` | `firstAirDate\|year` | Extracts first 4 chars of a date string; returns `''` on null |
| `join(sep)` | `genreList\|join(' / ')` | Joins an array with separator; returns `''` on null/empty |
| `words` | `seasonNumber\|words` | Converts integer to English words: `1` → `"one"`, `2` → `"two"` (via `number-to-words`) |
| `ordinal` | `seasonNumber\|ordinal` | Converts integer to ordinal: `1` → `"1st"`, `2` → `"2nd"` (via `number-to-words`) |
| `wordsOrdinal` | `seasonNumber\|wordsOrdinal` | Converts integer to ordinal words: `1` → `"first"`, `2` → `"second"` (via `number-to-words`) |

All transforms treat `null`/`undefined` input gracefully (return `null` or `''`) rather than throwing. For `words`, `ordinal`, and `wordsOrdinal` specifically, the implementation must guard against null input explicitly before calling `number-to-words` (the library itself will throw on null).

> **Default case for word transforms:** `words`, `wordsOrdinal` return lowercase (`"one"`, `"first"`). Pipe through `|upper` or `|lower` as needed. `ordinal` returns digits with suffix (`"1st"`) — case is not applicable.

### Security

- jexl evaluates expressions against a plain data object — no access to Node APIs, file system, or globals
- Template IDs validated against `TEMPLATE_ID_REGEX` (`/^(local\/[\w-]+|repos\/[\w-]+\/[\w-]+(\/[\w-]+)?)$/`) before file I/O (in loader)
- `{{logoPath}}` and `{{templateResources}}` are set server-side, never from user input — always use `logoPath` inside a `condition: "hasLogo"` step to avoid emitting the string `"null"`

---

## 10. `lib/poster-composite.ts` changes

```ts
export type CompositeParams = {
  image: ImageSource
  logo?: ImageSource
  outPath: string
  templateId?: string                    // NEW — optional
  mediaItem?: MediaItem | null           // NEW — optional, mutually exclusive with collection
  collection?: PlexCollection | null     // NEW — optional, mutually exclusive with mediaItem
  seasonNumber?: number | null           // NEW — optional, passed when generating a season poster
  stepOverrides?: Record<string, boolean> // NEW — optional, passed through to runTemplate
  collectionMemberCount?: number | null  // NEW — optional, queried by caller from collectionMembers table
}
```

Logic change:
- If `templateId` is provided: `templateDir = join(TEMPLATES_DIR, templateId)`; load template via `loadTemplate(templateId)`, build context via `buildTemplateContext({ templateDir, mediaItem, collection, logoPath, seasonNumber, collectionMemberCount })`, run engine via `runTemplate(template, context, posterPath, stepOverrides)` → use engine's `string[]` as IM args, then append `"-quality", "95", "-strip", outPath`
- If `templateId` is null/undefined: use existing hardcoded args (no behavior change)

The temp dir setup (downloading TMDB images, resolving upload keys) is unchanged. `posterPath` is the resolved base image path inside the temp dir.

---

## 11. `GET /api/templates` — ✅ Done

Returns all templates including invalid ones. No auth required (same as other GET routes in the app).

Response shape (matches `TemplateEntry` from `lib/template-loader.ts`):
```ts
{ templates: {
  id: string
  name: string
  description?: string
  version?: string
  author?: string
  stepCount?: number
  error?: string
}[] }
```

- Valid templates: all fields present except `error`
- Invalid templates: `{ id, name: id, error }` — `name` falls back to `id` if YAML is unreadable
- Empty array only if both `TEMPLATES_LOCAL_DIR` and `TEMPLATES_REPOS_DIR` don't exist

`listTemplates()` implementation: scans `TEMPLATES_LOCAL_DIR` and `TEMPLATES_REPOS_DIR` (not `TEMPLATES_DIR` root). Local templates 1 level deep; repo templates 3 levels deep (owner → repo → optional template subdir). On failure: caught, logged, fallback entry returned.

---

## 11b. `GET /api/templates/[id]` — single template

> Route file: `app/api/templates/[id]/route.ts` (already exists, currently only has `DELETE`). Add a `GET` handler to the same file.

Returns a single template's metadata including its steps (needed by future editor UI for `stepOverrides` toggle panel). Calls `loadTemplate(id)` directly — does **not** call `listTemplates()`.

The `id` param is `decodeURIComponent`-decoded before use (consistent with the existing `DELETE` handler).

Response:
```ts
{
  id: string
  name: string
  description: string | undefined
  steps: { name: string; condition: string | undefined }[]
}
```

Returns 404 if template ID fails `TEMPLATE_ID_REGEX` or file not found. Returns 500 if YAML invalid.

---

## 12. Preview route changes (`app/api/asset-folders/[id]/editor/preview/route.ts`)

Request body gains optional `templateId`, `title`, `seasonNumber`, and `stepOverrides`:
```ts
import { TEMPLATE_ID_REGEX } from "@/lib/template-loader"

const bodySchema = z.object({
  image: imageSourceSchema,
  logo: imageSourceSchema.optional(),
  title: z.string().optional(), // poster directory name (e.g. "The Bear (2022)")
  templateId: z.string().regex(TEMPLATE_ID_REGEX).optional(),  // e.g. "local/DarkMatte" or "repos/owner/repo/DarkMatte"
  seasonNumber: z.number().int().positive().optional(),
  stepOverrides: z.record(z.boolean()).optional(), // step name → force on/off; unknown names silently ignored
}).refine(
  (d) => !d.templateId || !!d.title,
  { message: "title is required when templateId is set", path: ["title"] }
)
```

> **⚠ Bug fix:** The original spec used `.regex(/^[\w-]+$/)` which rejects all real template IDs (they contain `/`). Must use `TEMPLATE_ID_REGEX` from `lib/template-loader`.

> `title` is already available in `poster-editor-dialog.tsx` as `dirTitle` (the poster directory name). It must be included in the POST body whenever `templateId` is set.

When `templateId` is present:
- Look up `posterMatch` for `(folderId, title)` — `title` is the poster directory name (e.g. `"The Bear (2022)"`) as passed by the editor client
- If `posterMatch` found: fetch `MediaItem` from DB — `posterMatch` has `tmdbId` + `mediaType`, use these to query `mediaItems`
- If no `posterMatch`: look up `PlexCollection` by `(folderId, title)` in `plexCollections`; if found, query `COUNT(*)` from `collectionMembers` where `collectionId = collection.id` → `collectionMemberCount`
- Pass `mediaItem` (or `null`), `collection` (or `null`), `collectionMemberCount` (or `null`), `templateId`, and `seasonNumber` to `posterComposite()` — at most one of `mediaItem`/`collection` is non-null

---

## 13. Editor dialog changes (`components/poster-editor-dialog.tsx`)

- New state: `selectedTemplateId: string` (default `""`)
- `GET /api/templates` fetched on dialog open (via `useQuery`, staleTime: 5 min)

### Template selector UI

Standard shadcn **Combobox** pattern: `Popover` + `Command` (both already installed). The trigger `Button` shows the selected template name (or "No template") + `ChevronsUpDown` icon; clicking opens a popover with a `CommandInput` search and a scrollable `CommandList`. Selecting an item sets `selectedTemplateId` and closes the popover.

Additional state: `open: boolean` (default `false`) to control popover visibility.

Structure:
```tsx
<Field>
  <Label>Template</Label>
  <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button variant="outline" role="combobox" aria-expanded={open} className="w-full justify-between">
        {selectedTemplate?.name ?? "No template"}
        <ChevronsUpDown data-icon="inline-end" />
      </Button>
    </PopoverTrigger>
    <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
      <Command>
        <CommandInput placeholder="Search templates..." />
        <CommandList>
          <CommandEmpty>No templates found.</CommandEmpty>
          <CommandGroup>
            <CommandItem
              value="No template"
              data-checked={selectedTemplateId === ""}
              onSelect={() => { setSelectedTemplateId(""); setOpen(false); }}
            >
              No template
            </CommandItem>
            {templates.map(t => (
              <CommandItem
                key={t.id}
                value={t.name}
                disabled={!!t.error}
                data-checked={selectedTemplateId === t.id}
                onSelect={() => { setSelectedTemplateId(t.id); setOpen(false); }}
              >
                <PosterThumb url={`/api/templates/${encodeURIComponent(t.id)}/thumb`} title={t.name} />
                <div className="flex flex-col min-w-0">
                  <span className="truncate">{t.name}</span>
                  {(t.description || t.error) && (
                    <span className={cn("text-xs truncate", t.error ? "text-destructive" : "text-muted-foreground")}>
                      {t.error ?? t.description}
                    </span>
                  )}
                </div>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </PopoverContent>
  </Popover>
</Field>
```

- `CommandItem` in this preset (radix-lyra) already renders a built-in `CheckIcon` via `group-data-[checked=true]/command-item:opacity-100`. Do **not** add manual `<Check>` icons — use `data-checked={selectedTemplateId === t.id}` on each `CommandItem` to activate it.
- `CommandItem` already has `gap-2` in its base styles — do **not** add `ml-*` / `mr-*` on children; the flex gap handles spacing automatically.
- `PosterThumb` imported from `components/ui/poster-thumb.tsx` (see file map — extracted from `dialog-search.tsx`); has internal `errored` state via `<img onError>` so 404 thumb URLs show the `ImageOff` placeholder automatically
- `CommandItem` handles its own focus/click; do **not** nest `PosterResultRow` (a `Button`) inside it
- `w-[var(--radix-popover-trigger-width)]` on `PopoverContent` — Radix exposes this CSS variable so the popover matches the trigger button width exactly; `w-full` alone does **not** work here
- While `isLoading`: render a `<Skeleton className="h-9 w-full" />` in place of the trigger button
- The entire template section is placed above the Generate Preview button, consistent with the layout of the TMDB image/logo sections

### Preview POST body
- `templateId`: omitted when `selectedTemplateId === ""`; otherwise set to `selectedTemplateId`
- `title` (= `dirTitle`): always included when `templateId` is set
- `selectedTemplateId` is always either `""` or a valid (non-error) id at submit time — invalid rows are `disabled`

---

## 14. Error handling

| Scenario | Behaviour |
|----------|-----------|
| Template file not found | `posterComposite` throws → preview route returns 500 |
| Template YAML invalid | `loadTemplate` throws → `listTemplates` catches and returns error entry; direct composite call returns 500 |
| Template Zod validation fails | Same as YAML invalid |
| jexl expression error in condition | Step skipped, error logged, generation continues |
| jexl expression error in arg interpolation | Step skipped, error logged, generation continues |
| `TEMPLATES_DIR` missing | `listTemplates()` returns `[]`, `GET /api/templates` returns `{ templates: [] }` |
| Template ID fails regex | Loader throws immediately, no file I/O attempted |
| Invalid template selected in UI | Impossible — `CommandItem` with `disabled={true}` cannot be selected |
| IM process exits non-zero (missing font, bad resource path, etc.) | `execFile` throws → `posterComposite` throws → preview route returns 500; IM stderr logged |

---

## 15. Example template using full metadata

```yaml
name: "Status Radiant"
description: "Status-colored border with rating badge and season label"
version: "1.0"

variables:
  borderColor:
    type: map
    source: "status"
    mappings:
      "Returning Series": "#00FF00"
      "Ended": "#FF0000"
      "Canceled": "#FF0000"
      "In Production": "#FFA500"
    default: "#FFFF00"

  ratingText:
    type: expr
    value: "'★ ' + voteAverageRounded"

steps:
  - name: "Gradient"
    args:
      - "{{templateResources}}/overlays/gradient.png"
      - "-composite"

  - name: "Status border"
    condition: "status != null"
    args:
      - "-stroke"
      - "{{borderColor}}"
      - "-strokewidth"
      - "9"
      - "-fill"
      - "none"
      - "-draw"
      - "rectangle 40,40 960,1460"

  - name: "Rating badge"
    condition: "voteAverage != null and voteAverage >= 7"
    args:
      - "-gravity"
      - "northeast"
      - "-stroke"
      - "none"
      - "-strokewidth"
      - "0"
      - "-fill"
      - "white"
      - "-pointsize"
      - "38"
      - "-annotate"
      - "+60+60"
      - "{{ratingText}}"

  - name: "Logo"
    condition: "hasLogo"
    args:
      - "("
      - "{{logoPath}}"
      - "-resize"
      - "700x300"
      - ")"
      - "-gravity"
      - "south"
      - "-geometry"
      - "+0+100"
      - "-composite"

  - name: "Season count label"
    condition: "isTv and seasonCount != null and !isSeason"
    args:
      - "-gravity"
      - "south"
      - "-stroke"
      - "none"
      - "-strokewidth"
      - "0"
      - "-fill"
      - "white"
      - "-pointsize"
      - "45"
      - "-annotate"
      - "+0+50"
      - "{{seasonCount}} Seasons"

  - name: "Season name label"
    condition: "isSeason and seasonName != null"
    args:
      - "-gravity"
      - "south"
      - "-stroke"
      - "none"
      - "-strokewidth"
      - "0"
      - "-fill"
      - "white"
      - "-pointsize"
      - "45"
      - "-annotate"
      - "+0+50"
      - "{{seasonName}}"
```
