CREATE TABLE `activity_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`ts` integer NOT NULL,
	`kind` text NOT NULL,
	`level` text DEFAULT 'info' NOT NULL,
	`summary` text NOT NULL,
	`trigger` text,
	`count` integer DEFAULT 0 NOT NULL,
	`items` text DEFAULT '[]' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `activity_log_ts_idx` ON `activity_log` (`ts`);