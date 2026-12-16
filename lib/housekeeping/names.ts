// lib/housekeeping/names.ts — name normalisation shared by Housekeeping and folder
// creation. Ported from Assetory (src/assetmon/assets.py + cleanup.py), so both apps
// read the same folders the same way.

/** Unicode NFC, so "é" typed two ways is one name. */
export function nfc(s: string): string {
  return s.normalize("NFC")
}

const SANITIZE_RE = /[\\/:*?"<>|]/g

/** Filesystem-safe view of a title, for fallback matching. */
export function sanitizeName(name: string): string {
  return nfc(name).replace(SANITIZE_RE, "").replace(/\s+/g, " ").trim().toLowerCase()
}

/** Punctuation-insensitive view: "Man vs. Baby (2025)" and "Man Vs Baby (2025)" -> "man vs baby 2025". */
export function looseName(name: string): string {
  return nfc(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
}

// Characters Kometa (pathvalidate) drops from a collection name to get its asset folder.
// eslint-disable-next-line no-control-regex
const KOMETA_INVALID_RE = /[\\/:*?"<>|\x00-\x1f]/g

/**
 * The asset folder Kometa reads for a collection called `name`: invalid characters
 * removed, trailing dots and spaces stripped ("Mission: Impossible" -> "Mission Impossible",
 * "Monsters, Inc." -> "Monsters, Inc").
 */
export function kometaFolderName(name: string): string {
  return nfc(name).replace(KOMETA_INVALID_RE, "").trim().replace(/[ .]+$/, "")
}

/** "&" reads as "and": "Love, Death & Robots" = "Love Death and Robots (2019)". */
export function andWord(name: string): string {
  return name.replace(/&/g, " and ")
}

/** "Alice in Borderland 2020 (2020)" -> "Alice in Borderland (2020)": media folders often repeat the year. */
export function oneYear(name: string): string {
  return name.replace(/\s+((?:19|20)\d{2})\s*\(\1\)\s*$/, " ($1)")
}

/** "Ajin (2016)" and "Ajin" -> "ajin", for spotting same-title siblings. */
export function baseTitle(name: string): string {
  return looseName(andWord(oneYear(name).replace(/\s*\((19|20)\d{2}\)\s*$/, "")))
}

/** "Howl's Moving Castle (2004)" and "Howls Moving Castle (2004)" -> "howlsmovingcastle2004". */
export function compact(name: string): string {
  return andWord(oneYear(nfc(name))).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "")
}

/** A single plain folder name: no separators, not hidden, not "." or "..". */
export function isPlainName(name: string): boolean {
  return !!name && name !== "." && name !== ".." && !name.startsWith(".") && !/[/\\\0]/.test(name)
}

export const YEAR_RE = /\((19|20)\d{2}\)/
export const IMAGE_RE = /\.(jpe?g|png|webp)$/i
