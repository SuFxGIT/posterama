# Icon Picker for Asset Folders — Design Spec

**Date:** 2026-03-12  
**Status:** Approved

---

## Overview

Allow users to choose a custom lucide icon for each asset folder from a curated set. The icon is shown in the folder list cards on the Asset Folders page, the sidebar, and the folder detail page header. Falls back to the type-based default (`Film` for movie, `Tv` for TV) when no icon is set.

The curated set is broad enough to give folders personality — not limited to media themes.

---

## Data Layer

### Schema change
Add nullable `icon` column to `asset_folders`:

```ts
icon: text("icon"),  // lucide icon name, e.g. "Clapperboard". null = use type default.
```

### Migration
New Drizzle migration file generated via `drizzle-kit generate`.

### Validators
- `createAssetFolderSchema` — add `icon: z.string().optional()` (null/undefined = use type default)
- `updateAssetFolderSchema` — add `icon: z.string().nullish()` (null = explicit clear, undefined = leave unchanged)

### API routes
- `POST /api/asset-folders` — pass `icon` through to insert
- `PATCH /api/asset-folders/[id]` — pass `icon` through to update; `null` clears the stored icon back to the type default

---

## Shared Utility

New file: `lib/folder-icon.ts`

```ts
export function getFolderIcon(folder: { type: "movie" | "tv"; icon?: string | null }): LucideIcon
```

- If `folder.icon` is set and exists in the curated static map → return that icon component
- If `folder.icon` is set but not in the curated map → silently fall back to type default (non-curated stored icons are not supported at render time; this is an accepted trade-off to avoid importing all ~1400 lucide icons)
- Otherwise → return `Film` (movie) or `Tv` (tv)

The picker search intentionally allows selecting any lucide icon; any non-curated icon selected will render as the type default in all display contexts. This is an acceptable edge case given the curated set covers all common media use cases.

---

## Icon Picker Component

No custom component needed. The icon field in `asset-folder-dialog.tsx` is a `ToggleGroup type="single"` (already installed, already used for the Type field) with `className="flex-wrap"`.

Each `ToggleGroupItem` contains just the icon. The first item is always **"Default"** — its value is `""` (empty string), and it renders `Film`/`Tv` based on the current `type` watch value. Selecting it sets `icon` to `null` (cleared). Remaining items are the curated set; their value is the icon name string.

No Popover, no Command, no custom components, no lazy loading.

### Curated set
~30 icons covering media, collections, and general folder personality. All statically imported.

**Media & entertainment:**
`Film`, `Clapperboard`, `Tv`, `MonitorPlay`, `Video`, `Camera`, `Mic`, `Music`, `Headphones`, `Radio`

**Collections & libraries:**
`BookOpen`, `BookMarked`, `Library`, `Archive`, `Package`, `Layers`

**Gaming & hobbies:**
`Gamepad2`, `Trophy`, `Sword`, `Zap`

**General / personality:**
`Star`, `Heart`, `Flame`, `Globe`, `Rocket`, `Mountain`, `Leaf`, `Coffee`, `Smile`, `HardDrive`

### Props (inline — no separate component file)
```ts
// value: current icon name string, or null/""
// onChange: form.setValue("icon", value === "" ? null : value)
// folderType: form.watch("type") — for rendering the Default item
```

---

## Integration Points

### `asset-folder-dialog.tsx`
- Add `icon` to `addSchema` defaultValues as `null`
- Edit mode defaultValues: `icon: folder.icon ?? null`
- Render `<IconPicker>` below the Type field, wired to `form.setValue("icon", ...)`
- Include `icon` in the mutation payload for both create and update
- Note: `editSchema` already extends `updateAssetFolderSchema`, so `icon` is inherited automatically — no separate `.extend()` needed in the dialog

### `app/asset-folders/page.tsx`
- Replace `folder.type === "movie" ? Film : Tv` with `getFolderIcon(folder)`

### `components/app-sidebar.tsx`
- Replace `folder.type === "movie" ? Film : Tv` with `getFolderIcon(folder)`

### `app/asset-folders/[id]/page.tsx`
- Replace `folder.type === "movie" ? Film : Tv` with `getFolderIcon(folder)`

---

## Out of Scope

- Color picker for icons
- Icon preview in the folder detail poster grid
- Searching/filtering icons

---

## Implementation Order

1. DB schema + migration
2. Update `lib/validators.ts`
3. `lib/folder-icon.ts` utility + `CURATED_ICONS` constant (shared between dialog and utility)
4. Wire icon `ToggleGroup` into `asset-folder-dialog.tsx`
5. Update the three render sites
