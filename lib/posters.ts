export type PosterItem = {
  title: string    // directory name, e.g. "Dune (2021)"
  thumbUrl: string // "/api/asset-folders/{id}/thumb/{encodedTitle}"
  hasPoster: boolean
}

// Supported poster filenames, checked in priority order.
// Covers Plex (poster.jpg), Jellyfin/Emby (poster.png), and WebP variants.
export const POSTER_FILENAMES = ["poster.jpg", "poster.jpeg", "poster.png", "poster.webp"] as const

export const THUMB_W = 300
export const THUMB_H = 450 // 2:3 poster ratio
export const THUMB_QUALITY = 80

export const CARD_GAP = 12 // px — gap between cards (matches gap-3)
export const GRID_PADDING = 16 // px each side — passed to virtualizer paddingStart/End
export const MIN_CARD_WIDTH = 120 // enforces 2-col minimum on narrow screens

// Height of the metadata area below the poster image:
// 8px (gap) + 20px (title, text-sm leading-5) + 4px (gap) + 24px (badge) = 56px
export const CARD_META_HEIGHT = 56
