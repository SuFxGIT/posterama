// lib/season-targets.ts — which seasons of a show bulk apply renders.

type TmdbSeason = { season_number?: unknown; air_date?: unknown }

/**
 * Seasons that already have a poster file, plus every TMDB season that has aired
 * (Specials only when there's a Season00 file). Ascending, no repeats.
 */
export function pickSeasonNumbers(seasonsJson: string | null | undefined, onDisk: number[], today: string): number[] {
  const nums = new Set(onDisk)
  let seasons: TmdbSeason[] = []
  try {
    const parsed: unknown = seasonsJson ? JSON.parse(seasonsJson) : []
    if (Array.isArray(parsed)) seasons = parsed as TmdbSeason[]
  } catch {
    // malformed JSON: only the files on disk count
  }
  for (const s of seasons) {
    const n = s.season_number
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1) continue
    if (typeof s.air_date !== "string" || s.air_date === "" || s.air_date > today) continue
    nums.add(n)
  }
  return [...nums].sort((a, b) => a - b)
}

/** "Breaking Bad (2008) · Season 2" style label for Activity. */
export function seasonItemLabel(title: string, seasonNumber: number): string {
  return `${title} · ${seasonNumber === 0 ? "Specials" : `Season ${seasonNumber}`}`
}
