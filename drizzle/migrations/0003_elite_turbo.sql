CREATE TABLE IF NOT EXISTS `api_cache` (
`cache_name` text NOT NULL,
`key` text NOT NULL,
`data` text NOT NULL,
`expires_at` integer NOT NULL,
PRIMARY KEY(`cache_name`, `key`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `api_cache_stats` (
`name` text PRIMARY KEY NOT NULL,
`hits` integer DEFAULT 0 NOT NULL,
`misses` integer DEFAULT 0 NOT NULL,
`size_bytes` integer DEFAULT 0 NOT NULL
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
