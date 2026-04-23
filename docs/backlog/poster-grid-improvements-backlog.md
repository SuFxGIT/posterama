# Poster Grid Improvements — Backlog

These items were discussed and confirmed during brainstorming on 2026-04-23.
Resume with the brainstorming skill when ready to implement.

## Confirmed Items

1. **Click poster image → open editor** — same behaviour as "Edit Poster" dropdown item
2. **Persist card size** → `localStorage` (global, survives page reload)
3. **`/` shortcut to focus search** — when no input/textarea is focused
4. **Persist filters + sort** → `sessionStorage` keyed by `folderId` (per-folder, survives in-session navigation)
5. **Scroll position restoration** → `sessionStorage` keyed by `folderId`
6. **Non-collection filter toggle** — extends `TypeFilter` to `"collection" | "non-collection"`, mutually exclusive pair in toolbar
7. **Right-click context menu** — same items as `MoreHorizontal` dropdown, alongside it (not replacing); shadcn `ContextMenu` component

## Decisions Made

- Filters are per-folder (not global)
- Sort key also persisted per-folder alongside filters
- Right-click menu is alongside the existing dropdown (not replacing it)
- URL sync was considered and rejected in favour of sessionStorage
