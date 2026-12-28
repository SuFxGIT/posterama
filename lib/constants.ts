import { join } from "path"

export const ASSETS_ROOT = process.env.ASSETS_PATH ?? "/assets"
export const THUMBS_DIR = process.env.THUMBS_PATH ?? "/config/thumbs"
export const TMDB_POSTER_BASE = "https://image.tmdb.org/t/p/w92"
export const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/original"
export const TMDB_THUMB_BASE = "https://image.tmdb.org/t/p/w185"
export const TMDB_THUMB_BASE_WIDE = "https://image.tmdb.org/t/p/w500"
export const PREVIEW_FILE_PREFIX = "_preview_"
export const UPLOAD_FILE_PREFIX = "_upload_"
export const TEMPLATES_DIR = process.env.TEMPLATES_PATH ?? "/config/templates"
export const TEMPLATES_LOCAL_DIR = join(TEMPLATES_DIR, "local")
export const TEMPLATES_REPOS_DIR = join(TEMPLATES_DIR, "repos")
// First-seen copy of every poster Posterama overwrites, so changes can be undone
// and templates are re-applied to the original instead of stacking.
export const ORIGINALS_DIR = process.env.ORIGINALS_PATH ?? "/config/originals"
// The clean image (before the template) behind each poster Posterama saved, so a new
// template can start from the current poster's own image instead of stacking on it.
export const BASES_DIR = process.env.BASES_PATH ?? "/config/bases"
// Logos for collections TMDB has none for (studios, charts, Kometa lists): <title>.png,
// used by bulk apply in place of the borrowed member logo.
export const COLLECTION_LOGOS_DIR = process.env.COLLECTION_LOGOS_PATH ?? "/config/collection-logos"
