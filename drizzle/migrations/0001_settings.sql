CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`tmdb_api_key` text,
	`fanart_api_key` text,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
