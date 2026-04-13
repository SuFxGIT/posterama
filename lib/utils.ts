import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export type ParsedTitle =
  | { strategy: "tmdb-id"; tmdbId: number }
  | { strategy: "imdb-id"; imdbId: string }
  | { strategy: "search"; title: string; year: number }
  | { strategy: "none" }

const TMDB_ID_RE = /\btmdb-(\d+)\b/i
const IMDB_ID_RE = /\bimdb-(tt\d+)\b/i
export const DIR_YEAR_RE = /\((\d{4})\)/

export function formatTitleWithYear(title: string, year?: number | null): string {
  return year ? `${title} (${year})` : title
}

export function parseDirectoryTitle(name: string): ParsedTitle {
  const tmdbMatch = TMDB_ID_RE.exec(name)
  if (tmdbMatch) return { strategy: "tmdb-id", tmdbId: Number(tmdbMatch[1]) }

  const imdbMatch = IMDB_ID_RE.exec(name)
  if (imdbMatch) return { strategy: "imdb-id", imdbId: imdbMatch[1] }

  const yearMatch = DIR_YEAR_RE.exec(name)
  if (yearMatch) {
    const title = name.slice(0, yearMatch.index).trimEnd()
    return { strategy: "search", title, year: Number(yearMatch[1]) }
  }

  return { strategy: "none" }
}
