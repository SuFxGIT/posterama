CREATE TABLE `scheduled_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`enabled` integer DEFAULT 0 NOT NULL,
	`cron_expr` text DEFAULT '0 3 * * *' NOT NULL,
	`last_run_at` integer,
	`last_run_status` text,
	`last_run_error` text
);
