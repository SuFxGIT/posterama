# Poster Grid Responsiveness

## Overview

The poster grid uses a **computed column layout** — not CSS breakpoints. Column count and card size are calculated at runtime from the actual container pixel width, then passed into a row-virtualised renderer.

---

## Data Flow

```
App (AutoSizer)
  └─ PosterView
      └─ PosterGrid
          └─ calculateGridLayout()  ← responsible for all sizing
              └─ useVirtualizer()   ← renders only visible rows
```

`AutoSizer` (`react-virtualized-auto-sizer`) measures the available space and passes `containerWidth` / `containerHeight` down. Nothing in the grid uses CSS media queries.

---

## Key Constants

All in [src/components/PosterGrid.tsx](../src/components/PosterGrid.tsx) and [src/components/ui/grid-utils.ts](../src/components/ui/grid-utils.ts):

| Constant | Value | Description |
|---|---|---|
| `MIN_CARD_WIDTH` | `140px` | Smallest a card can be |
| `MAX_CARD_WIDTH` | `280px` | Largest a card can be |
| `PREFERRED_MIN_CARD_WIDTH` | `180px` | Preferred minimum — cards at or above this score higher |
| `POSTER_ASPECT_RATIO` | `2/3` | Width:height ratio of the poster image |
| `CARD_INFO_HEIGHT` | `64px` | Height of the title/badge area below the image |
| `GAP` | `16px` | Gap between cards (both horizontal and vertical) |
| `CELL_PADDING` | `8px` | Padding inside each cell |
| `DEFAULT_SCROLLBAR_WIDTH` | `17px` | Reserved for the scrollbar |
| `MOBILE_BREAKPOINT` | `768px` | Below this, mobile scoring rules apply |
| `SIDEBAR_WIDTH` | `28px` | Letter-index sidebar width (deducted when sortBy = title) |

---

## Layout Algorithm

Defined in [src/components/ui/grid-layout-utils.ts](../src/components/ui/grid-layout-utils.ts) — `calculateGridLayout()`.

### 1. Available width

```
availableWidth = containerWidth - scrollbarWidth - sidebarWidth
```

`sidebarWidth` is `28px` when the A–Z letter index is visible (i.e. `sortBy === 'title'`), otherwise `0`.

### 2. Column range

```
minColumns = isMobile ? 2 : 1
maxColumns = floor(availableWidth / (MIN_CARD_WIDTH + GAP))
```

On mobile (< 768px) the minimum is always 2 columns.

### 3. Scoring

Every column count from `minColumns` to `maxColumns` is evaluated:

```
cardWidth   = availableWidth / cols - GAP
utilization = (cardWidth + GAP) * cols / availableWidth

preferredBonus = cardWidth >= PREFERRED_MIN_CARD_WIDTH ? 1.1 : 1.0
mobileBonus    = isMobile && cols >= 2               ? 1.15 : 1.0

score = utilization × preferredBonus × mobileBonus
```

The column count with the highest score — whose total width still fits — wins.

### 4. Final dimensions

```
cardHeight  = cardWidth / POSTER_ASPECT_RATIO   (= cardWidth × 1.5)
rowHeight   = cardHeight + CARD_INFO_HEIGHT + GAP
columnWidth = cardWidth + GAP
rowCount    = ceil(itemCount / columnCount)
```

---

## Virtualization

`@tanstack/react-virtual` (`useVirtualizer`) is used for row-level virtualisation. Only the rows currently in the viewport (plus 2-row overscan) are rendered in the DOM. Each virtual row renders `columnCount` cards side-by-side.

This means the grid handles thousands of items without DOM bloat, and the layout recalculates automatically whenever `containerWidth` changes.

---

## Letter-Index Sidebar

When `sortBy === 'title'`, a 28px-wide A–Z sidebar is shown on the right. This width is subtracted from `availableWidth` before column calculation so the grid doesn't overlap it.

---

## Tuning the Layout

To change how cards are sized or how many columns appear:

- **Fewer, larger cards** → increase `MIN_CARD_WIDTH` / `PREFERRED_MIN_CARD_WIDTH`
- **More, smaller cards** → decrease `MIN_CARD_WIDTH`
- **Cap card size** → adjust `MAX_CARD_WIDTH`
- **Change spacing** → adjust `GAP` in `grid-utils.ts` (affects both axes)
- **Change mobile threshold** → adjust `MOBILE_BREAKPOINT` in `grid-utils.ts`
- **Change scoring weights** → edit `preferredBonus` / `mobileBonus` multipliers in `calculateGridLayout()`

All constants are co-located in two files:
- `src/components/PosterGrid.tsx` — poster-specific sizing
- `src/components/ui/grid-utils.ts` — shared layout constants
- `src/components/ui/grid-layout-utils.ts` — shared algorithm
