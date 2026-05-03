// lib/tmdb-images.ts

export type TmdbImage = {
  filePath: string
  isoLang: string | null
  aspectRatio: number
  width: number
  height: number
  voteAverage: number
  fileType?: string
  seasonNumber: number | null
}

export type TmdbImagesResponse = {
  posters: TmdbImage[]
  backdrops: TmdbImage[]
  logos: TmdbImage[]
}

/** Maps a raw TMDB image record. seasonNumber defaults to null. */
export function mapImage(
  r: Record<string, unknown>,
  seasonNumber: number | null = null
): TmdbImage {
  return {
    filePath: r.file_path as string,
    isoLang: (r.iso_639_1 as string | null) ?? null,
    aspectRatio: r.aspect_ratio as number,
    width: r.width as number,
    height: r.height as number,
    voteAverage: r.vote_average as number,
    fileType: r.file_type as string | undefined,
    seasonNumber,
  }
}

/** Returns a new array sorted by voteAverage descending. Does not mutate. */
export function sortByVoteDesc<T extends { voteAverage: number }>(images: T[]): T[] {
  return [...images].sort((a, b) => b.voteAverage - a.voteAverage)
}

/** Maps a raw TMDB image record array, filtering out SVG entries before mapping. */
export function mapImages(
  records: Record<string, unknown>[],
  seasonNumber: number | null = null
): TmdbImage[] {
  return records
    .filter(r => !String(r.file_path ?? "").toLowerCase().endsWith(".svg"))
    .map(r => mapImage(r, seasonNumber))
}

/** Removes duplicate entries by filePath, keeping the first occurrence. */
export function dedupeByFilePath<T extends { filePath: string }>(images: T[]): T[] {
  const seen = new Set<string>()
  return images.filter((i) => {
    if (seen.has(i.filePath)) return false
    seen.add(i.filePath)
    return true
  })
}
