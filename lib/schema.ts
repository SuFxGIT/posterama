import { sql } from "drizzle-orm"
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"

export const assetFolders = sqliteTable("asset_folders", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  type: text("type", { enum: ["movie", "tv", "collection"] }).notNull(),
  path: text("path").notNull().unique(),
  plexLibraryKeys: text("plex_library_keys"),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch() * 1000)`),
  totalCount:      integer("total_count").notNull().default(0),
  matchedCount:    integer("matched_count").notNull().default(0),
  unmatchedCount:  integer("unmatched_count").notNull().default(0),
  withPosterCount: integer("with_poster_count").notNull().default(0),
  collectionCount: integer("collection_count").notNull().default(0),
})

export type AssetFolder = typeof assetFolders.$inferSelect
export type NewAssetFolder = typeof assetFolders.$inferInsert

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  tmdbApiKey: text("tmdb_api_key"),
  fanartApiKey: text("fanart_api_key"),
  plexUrl: text("plex_url"),
  plexToken: text("plex_token"),
  // Sidebar "new since you last opened Activity" counter.
  showActivityCounter: integer("show_activity_counter", { mode: "boolean" }).notNull().default(true),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch() * 1000)`),
})

export type Settings = typeof settings.$inferSelect

export function parsePlexKeys(raw: string | null | undefined): string[] {
  if (!raw) return []
  try { return JSON.parse(raw) as string[] } catch { return [] }
}

export const mediaItems = sqliteTable(
  "media_items",
  {
    tmdbId: integer("tmdb_id").notNull(),
    mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
    title: text("title").notNull(),
    originalTitle: text("original_title"),
    year: integer("year"),
    overview: text("overview"),
    tagline: text("tagline"),
    genres: text("genres"), // JSON string: [{id, name}]
    runtime: integer("runtime"),
    voteAverage: real("vote_average"),
    imdbId: text("imdb_id"),
    certification: text("certification"),
    posterPath: text("poster_path"),
    backdropPath: text("backdrop_path"),
    status: text("status"),
    originalLanguage: text("original_language"),
    popularity: real("popularity"),
    numberOfSeasons: integer("number_of_seasons"),
    numberOfEpisodes: integer("number_of_episodes"),
    firstAirDate: text("first_air_date"),
    lastAirDate: text("last_air_date"),
    inProduction: integer("in_production"), // 0 | 1
    networks: text("networks"), // JSON string: [{id, name, logo_path}]
    seasons: text("seasons"), // JSON string: [{season_number, episode_count, air_date, name}]
    syncedAt: integer("synced_at").notNull().default(sql`(unixepoch() * 1000)`),
  },
  (table) => [primaryKey({ columns: [table.tmdbId, table.mediaType] })]
)

export type MediaItem = typeof mediaItems.$inferSelect
export type NewMediaItem = typeof mediaItems.$inferInsert

export const posterMatches = sqliteTable(
  "poster_matches",
  {
    folderId: text("folder_id")
      .notNull()
      .references(() => assetFolders.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    tmdbId: integer("tmdb_id").notNull(),
    mediaType: text("media_type", { enum: ["movie", "tv"] }).notNull(),
    matchSource: text("match_source", { enum: ["plex", "tmdb-id", "imdb-id", "search", "manual"] }),
    matchedAt: integer("matched_at").notNull().default(sql`(unixepoch() * 1000)`),
  },
  (table) => [primaryKey({ columns: [table.folderId, table.title] })]
)

export type PosterMatch = typeof posterMatches.$inferSelect

export const plexCollections = sqliteTable(
  "plex_collections",
  {
    id: text("id").primaryKey(),
    folderId: text("folder_id")
      .notNull()
      .references(() => assetFolders.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    plexRatingKey: text("plex_rating_key"),
    summary: text("summary"),
    tmdbId: integer("tmdb_id"),
    tmdbPosterPath: text("tmdb_poster_path"),
    matchedAt: integer("matched_at").notNull().default(sql`(unixepoch() * 1000)`),
  },
  (t) => [uniqueIndex("uq_plex_collections_folder_title").on(t.folderId, t.title)]
)

export type PlexCollection = typeof plexCollections.$inferSelect
export type NewPlexCollection = typeof plexCollections.$inferInsert

export const collectionMembers = sqliteTable(
  "collection_members",
  {
    collectionId: text("collection_id")
      .notNull()
      .references(() => plexCollections.id, { onDelete: "cascade" }),
    memberTitle:     text("member_title").notNull(),
    memberTmdbId:    integer("member_tmdb_id"),
    memberMediaType: text("member_media_type", { enum: ["movie", "tv"] }),
  },
  (t) => [primaryKey({ columns: [t.collectionId, t.memberTitle] })]
)

export type CollectionMember = typeof collectionMembers.$inferSelect

export const scheduledTasks = sqliteTable("scheduled_tasks", {
  id: text("id").primaryKey(),            // "library-sync" | "library-resync" | "clear-thumbnails"
  label: text("label").notNull(),
  enabled: integer("enabled").notNull().default(0),
  cronExpr: text("cron_expr").notNull().default("0 3 * * *"),
  lastRunAt: integer("last_run_at"),
  lastRunStatus: text("last_run_status"), // "success" | "error" | null
  lastRunError: text("last_run_error"),
  // Unused since Normalize Folders was removed; column kept to avoid a migration.
  runAfterLibrarySync: integer("run_after_library_sync").notNull().default(0),
})

export type ScheduledTask = typeof scheduledTasks.$inferSelect

export const apiCache = sqliteTable(
  "api_cache",
  {
    cacheName: text("cache_name").notNull(),
    key:       text("key").notNull(),
    data:      text("data").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.cacheName, table.key] })]
)

export const apiCacheStats = sqliteTable("api_cache_stats", {
  name:      text("name").primaryKey(),
  hits:      integer("hits").notNull().default(0),
  misses:    integer("misses").notNull().default(0),
  sizeBytes: integer("size_bytes").notNull().default(0),
})

export const seasonPosterStates = sqliteTable(
  "season_poster_states",
  {
    folderId:     text("folder_id").notNull().references(() => assetFolders.id, { onDelete: "cascade" }),
    dirTitle:     text("dir_title").notNull(),
    seasonNumber: integer("season_number").notNull(),
    hasPoster:    integer("has_poster", { mode: "boolean" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.folderId, t.dirTitle, t.seasonNumber] })]
)

export type SeasonPosterState = typeof seasonPosterStates.$inferSelect

export const templateRepos = sqliteTable("template_repos", {
  id: text("id").primaryKey(),
  url: text("url").notNull().unique(),
  label: text("label").notNull(),
  dirName: text("dir_name").notNull().unique(),
  lastSyncedAt: integer("last_synced_at"),
  lastSyncError: text("last_sync_error"),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch() * 1000)`),
})

export type TemplateRepo = typeof templateRepos.$inferSelect
export type NewTemplateRepo = typeof templateRepos.$inferInsert

// What Posterama changed or ran, newest last. Written once per finished action.
export const activityLog = sqliteTable(
  "activity_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ts: integer("ts").notNull(),
    kind: text("kind", { enum: ["templates", "posters", "tasks", "housekeeping"] }).notNull(),
    level: text("level", { enum: ["info", "error"] }).notNull().default("info"),
    summary: text("summary").notNull(),
    trigger: text("trigger"),
    count: integer("count").notNull().default(0),
    /** JSON array of { title, folder?, result?, note? }, at most ACTIVITY_MAX_ITEMS */
    items: text("items").notNull().default("[]"),
  },
  (t) => [index("activity_log_ts_idx").on(t.ts)]
)

export type ActivityRow = typeof activityLog.$inferSelect

// Templates starred in the template pickers; they are listed first there.
export const templateFavorites = sqliteTable("template_favorites", {
  templateId: text("template_id").primaryKey(),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch() * 1000)`),
})
