export type PosterItem = {
  dirTitle: string        // raw filesystem dir name — key for mutations, thumb URL, match lookups
  displayTitle: string    // TMDB title if matched; folder title stripped of year suffix if not
  year: number | null     // TMDB year if matched; year from folder name if parseable; null otherwise
  isMatched: boolean      // true → matched in DB; false → show Unmatched badge
  isCollection: boolean   // true when this directory is in plex_collections
  thumbUrl: string
  hasPoster: boolean
  hasOriginal: boolean    // Posterama replaced this poster and kept the original (restorable)
  inCollection: boolean   // a title that belongs to one of this folder's Plex collections
  modifiedAt: number
}

// Supported poster filenames, checked in priority order.
// Covers Plex (poster.jpg), Jellyfin/Emby (poster.png), and WebP variants.
export const POSTER_FILENAMES = ["poster.jpg", "poster.jpeg", "poster.png", "poster.webp"] as const

// Matches season poster filenames (e.g. Season01.webp, Season1.jpg, Season02.png).
// Capture group 1 contains the digit string (e.g. "01") for season-number extraction.
export const SEASON_FILE_RE = /^Season(\d+)\./i

export const THUMB_W = 200
export const THUMB_H = 300 // 2:3 poster ratio
export const THUMB_QUALITY = 70 // WebP quality (equivalent to ~50 JPEG)

export const CARD_GAP = 12 // px — gap between cards (matches gap-3)
export const GRID_PADDING = 16 // px each side — passed to virtualizer paddingStart/End
export const MIN_CARD_WIDTH = 120 // enforces 2-col minimum on narrow screens

export type CardSize = "sm" | "md" | "lg"
export const CARD_SIZE_MIN_WIDTH: Record<CardSize, number> = {
  sm: 120,
  md: 180,
  lg: 260,
}

// Height of the metadata area below the poster image:
// 8px (gap) + 20px (title, text-sm leading-5) + 4px (gap) + 24px (badge) = 56px
export const CARD_META_HEIGHT = 56

// Hide year badge below this card width to prevent badge-row overflow.
// At sm size (120px min) and md size (180px min) the badge row is too cramped;
// 200px ensures the year badge only appears at lg card sizes and above.
export const YEAR_BADGE_MIN_WIDTH = 200
