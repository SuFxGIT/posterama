import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { eq } from "drizzle-orm"
import path from "path"
import * as schema from "./schema"
import { assetFolders, settings } from "./schema"
import type { UpdateSettingsInput } from "./validators"

const DB_PATH = process.env.DB_PATH ?? "/config/posterama.db"

const sqlite = new Database(DB_PATH)
sqlite.pragma("journal_mode = WAL")
sqlite.pragma("foreign_keys = ON")

export const db = drizzle(sqlite, { schema })

// Run migrations automatically on startup (safe to call multiple times)
migrate(db, {
  migrationsFolder: path.join(process.cwd(), "drizzle/migrations"),
})

export function getAssetFolderById(id: string) {
  return db.select().from(assetFolders).where(eq(assetFolders.id, id)).get()
}

export function getSettings() {
  return db.select().from(settings).where(eq(settings.id, 1)).get() ?? null
}

export function upsertSettings(data: UpdateSettingsInput) {
  return db
    .insert(settings)
    .values({ id: 1, ...data, updatedAt: Date.now() })
    .onConflictDoUpdate({
      target: settings.id,
      set: { ...data, updatedAt: Date.now() },
    })
    .returning()
    .get()
}
