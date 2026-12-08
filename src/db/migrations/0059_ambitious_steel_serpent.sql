CREATE TABLE `coordinators` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text,
	`created_at` text NOT NULL,
	`created_by` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `coordinators_created_idx` ON `coordinators` (`created_at`);--> statement-breakpoint
ALTER TABLE `runs` ADD `coordinator_id` text;--> statement-breakpoint
CREATE INDEX `runs_coordinator_created_idx` ON `runs` (`coordinator_id`,`created_at`);