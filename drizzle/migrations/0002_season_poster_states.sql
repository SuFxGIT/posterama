CREATE TABLE IF NOT EXISTS "season_poster_states" (
  "folder_id"     TEXT NOT NULL,
  "dir_title"     TEXT NOT NULL,
  "season_number" INTEGER NOT NULL,
  "has_poster"    INTEGER NOT NULL,
  PRIMARY KEY ("folder_id", "dir_title", "season_number")
);
