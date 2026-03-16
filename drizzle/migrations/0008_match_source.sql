ALTER TABLE `poster_matches` DROP COLUMN `is_manual`;
--> statement-breakpoint
ALTER TABLE `poster_matches` ADD COLUMN `match_source` text;
