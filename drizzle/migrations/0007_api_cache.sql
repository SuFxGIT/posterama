CREATE TABLE `api_cache` (
	`cache_name` text NOT NULL,
	`key` text NOT NULL,
	`data` text NOT NULL,
	`expires_at` integer NOT NULL,
	PRIMARY KEY(`cache_name`, `key`)
);
--> statement-breakpoint
CREATE TABLE `api_cache_stats` (
	`name` text PRIMARY KEY NOT NULL,
	`hits` integer DEFAULT 0 NOT NULL,
	`misses` integer DEFAULT 0 NOT NULL
);
