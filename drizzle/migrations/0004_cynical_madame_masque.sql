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
CREATE TABLE `poster_matches` (
`folder_id` text NOT NULL,
`title` text NOT NULL,
`tmdb_id` integer NOT NULL,
`media_type` text NOT NULL,
`matched_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
PRIMARY KEY(`folder_id`, `title`),
FOREIGN KEY (`folder_id`) REFERENCES `asset_folders`(`id`) ON UPDATE no action ON DELETE cascade
);
