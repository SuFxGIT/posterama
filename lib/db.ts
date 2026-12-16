import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import { eq } from "drizzle-orm"
import path from "path"
import * as schema from "./schema"
import { assetFolders, scheduledTasks, settings } from "./schema"
import type { UpdateSettingsInput } from "./validators"

const DB_PATH = process.env.DB_PATH ?? "/config/posterama.db"

// During `next build`, 23 workers import this module concurrently. Using an
// in-memory DB per worker avoids migration races on the shared file.
const isBuilding = process.env.NEXT_PHASE === "phase-production-build"

const sqlite = new Database(isBuilding ? ":memory:" : DB_PATH)
sqlite.pragma("foreign_keys = ON")
if (!isBuilding) {
  sqlite.pragma("journal_mode = WAL")
  sqlite.pragma("busy_timeout = 30000")
}

export const db = drizzle(sqlite, { schema })

// Run migrations automatically on startup (safe to call multiple times)
migrate(db, {
  migrationsFolder: path.join(process.cwd(), "drizzle/migrations"),
})

// Seed default scheduled tasks (skips if already present)
db.insert(scheduledTasks)
  .values([
    { id: "library-sync",          label: "Quick Sync",                 enabled: 1, cronExpr: "0 3 * * *"    },
    { id: "library-resync",        label: "Full Sync",                  enabled: 0, cronExpr: "0 3 * * 0"    },
    { id: "clear-thumbnails",      label: "Clear Thumbnail Cache",      enabled: 0, cronExpr: "0 4 * * 0"    },
    { id: "plex-recently-added",   label: "Plex Recently Added",        enabled: 1, cronExpr: "0 * * * *"    },
    { id: "plex-collection-sync",  label: "Plex Collection Sync",       enabled: 1, cronExpr: "0 3 * * *"    },
    { id: "repos-sync",            label: "Sync Template Repositories", enabled: 0, cronExpr: "0 4 * * *"    },
    { id: "create-asset-folders",  label: "Create Missing Asset Folders", enabled: 0, cronExpr: "30 3 * * *" },
    { id: "purge-asset-trash",     label: "Empty Old Trash",            enabled: 1, cronExpr: "15 4 * * *"   },
  ])
  .onConflictDoNothing()
  .run()

// Keep labels up to date for existing installs (idempotent)
db.update(scheduledTasks).set({ label: "Quick Sync" }).where(eq(scheduledTasks.id, "library-sync")).run()
db.update(scheduledTasks).set({ label: "Full Sync" }).where(eq(scheduledTasks.id, "library-resync")).run()
db.update(scheduledTasks).set({ label: "Clear Thumbnail Cache" }).where(eq(scheduledTasks.id, "clear-thumbnails")).run()
db.update(scheduledTasks).set({ label: "Plex Recently Added" }).where(eq(scheduledTasks.id, "plex-recently-added")).run()
db.update(scheduledTasks).set({ label: "Plex Collection Sync" }).where(eq(scheduledTasks.id, "plex-collection-sync")).run()
db.update(scheduledTasks).set({ label: "Sync Template Repositories" }).where(eq(scheduledTasks.id, "repos-sync")).run()

// Normalize Folders was removed (Housekeeping replaced it); drop its row on existing installs
db.delete(scheduledTasks).where(eq(scheduledTasks.id, "normalize-folders")).run()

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
