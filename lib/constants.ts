import { join } from "path"

export const ASSETS_ROOT = process.env.ASSETS_PATH ?? "/assets"
export const THUMBS_DIR = process.env.THUMBS_PATH ?? "/config/thumbs"
export const TMDB_POSTER_BASE = "https://image.tmdb.org/t/p/w92"
export const TRASH_DIR = process.env.TRASH_PATH ?? "/config/trash"
export const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/original"
export const TMDB_THUMB_BASE = "https://image.tmdb.org/t/p/w185"
export const TMDB_THUMB_BASE_WIDE = "https://image.tmdb.org/t/p/w500"
export const PREVIEW_FILE_PREFIX = "_preview_"
export const UPLOAD_FILE_PREFIX = "_upload_"
export const TEMPLATES_DIR = process.env.TEMPLATES_PATH ?? "/config/templates"
export const TEMPLATES_LOCAL_DIR = join(TEMPLATES_DIR, "local")
export const TEMPLATES_REPOS_DIR = join(TEMPLATES_DIR, "repos")
