CREATE TABLE plex_collections (
  id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL REFERENCES asset_folders(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  plex_rating_key TEXT,
  summary TEXT,
  tmdb_id INTEGER,
  tmdb_poster_path TEXT,
  matched_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  UNIQUE(folder_id, title)
);
--> statement-breakpoint
CREATE TABLE collection_members (
  collection_id TEXT NOT NULL REFERENCES plex_collections(id) ON DELETE CASCADE,
  member_title TEXT NOT NULL,
  PRIMARY KEY (collection_id, member_title)
);
