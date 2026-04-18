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
	`misses` integer DEFAULT 0 NOT NULL,
	`size_bytes` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `asset_folders` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`type` text NOT NULL,
	`path` text NOT NULL,
	`plex_library_keys` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`total_count` integer DEFAULT 0 NOT NULL,
	`matched_count` integer DEFAULT 0 NOT NULL,
	`unmatched_count` integer DEFAULT 0 NOT NULL,
	`with_poster_count` integer DEFAULT 0 NOT NULL,
	`collection_count` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_folders_path_unique` ON `asset_folders` (`path`);--> statement-breakpoint
CREATE TABLE `collection_members` (
	`collection_id` text NOT NULL,
	`member_title` text NOT NULL,
	PRIMARY KEY(`collection_id`, `member_title`),
	FOREIGN KEY (`collection_id`) REFERENCES `plex_collections`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `media_items` (
	`tmdb_id` integer NOT NULL,
	`media_type` text NOT NULL,
	`title` text NOT NULL,
	`original_title` text,
	`year` integer,
	`overview` text,
	`tagline` text,
	`genres` text,
	`runtime` integer,
	`vote_average` real,
	`imdb_id` text,
	`certification` text,
	`poster_path` text,
	`backdrop_path` text,
	`status` text,
	`original_language` text,
	`popularity` real,
	`number_of_seasons` integer,
	`number_of_episodes` integer,
	`first_air_date` text,
	`last_air_date` text,
	`in_production` integer,
	`networks` text,
	`seasons` text,
	`synced_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`tmdb_id`, `media_type`)
);
--> statement-breakpoint
CREATE TABLE `plex_collections` (
	`id` text PRIMARY KEY NOT NULL,
	`folder_id` text NOT NULL,
	`title` text NOT NULL,
	`plex_rating_key` text,
	`summary` text,
	`tmdb_id` integer,
	`tmdb_poster_path` text,
	`matched_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`folder_id`) REFERENCES `asset_folders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_plex_collections_folder_title` ON `plex_collections` (`folder_id`,`title`);--> statement-breakpoint
CREATE TABLE `poster_matches` (
	`folder_id` text NOT NULL,
	`title` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`media_type` text NOT NULL,
	`match_source` text,
	`matched_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`folder_id`, `title`),
	FOREIGN KEY (`folder_id`) REFERENCES `asset_folders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `scheduled_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`enabled` integer DEFAULT 0 NOT NULL,
	`cron_expr` text DEFAULT '0 3 * * *' NOT NULL,
	`last_run_at` integer,
	`last_run_status` text,
	`last_run_error` text,
	`run_after_library_sync` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `season_poster_states` (
	`folder_id` text NOT NULL,
	`dir_title` text NOT NULL,
	`season_number` integer NOT NULL,
	`has_poster` integer NOT NULL,
	PRIMARY KEY(`folder_id`, `dir_title`, `season_number`),
	FOREIGN KEY (`folder_id`) REFERENCES `asset_folders`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`tmdb_api_key` text,
	`fanart_api_key` text,
	`plex_url` text,
	`plex_token` text,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `template_repos` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`label` text NOT NULL,
	`dir_name` text NOT NULL,
	`last_synced_at` integer,
	`last_sync_error` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `template_repos_url_unique` ON `template_repos` (`url`);--> statement-breakpoint
CREATE UNIQUE INDEX `template_repos_dir_name_unique` ON `template_repos` (`dir_name`);