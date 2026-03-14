import { sql } from "drizzle-orm"
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

export const assetFolders = sqliteTable("asset_folders", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  type: text("type", { enum: ["movie", "tv"] }).notNull(),
  path: text("path").notNull().unique(),
  plexLibraryKeys: text("plex_library_keys"),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch() * 1000)`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch() * 1000)`),
})

export type AssetFolder = typeof assetFolders.$inferSelect
export type NewAssetFolder = typeof assetFolders.$inferInsert

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  tmdbApiKey: text("tmdb_api_key"),
  fanartApiKey: text("fanart_api_key"),
  plexUrl: text("plex_url"),
  plexToken: text("plex_token"),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch() * 1000)`),
})

export type Settings = typeof settings.$inferSelect

export function parsePlexKeys(raw: string | null | undefined): string[] {
  if (!raw) return []
  try { return JSON.parse(raw) as string[] } catch { return [] }
}
