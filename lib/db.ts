import Database from "better-sqlite3"
import { drizzle } from "drizzle-orm/better-sqlite3"
import { migrate } from "drizzle-orm/better-sqlite3/migrator"
import path from "path"
import * as schema from "./schema"

const DB_PATH = process.env.DB_PATH ?? "/config/posterama.db"

const sqlite = new Database(DB_PATH)
sqlite.pragma("journal_mode = WAL")

export const db = drizzle(sqlite, { schema })

// Run migrations automatically on startup (safe to call multiple times)
migrate(db, {
  migrationsFolder: path.join(process.cwd(), "drizzle/migrations"),
})
