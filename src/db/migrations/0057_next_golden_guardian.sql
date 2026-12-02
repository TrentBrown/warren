ALTER TABLE `runs` ADD `delivery_mode` text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE `runs` ADD `delivery_authorization` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `delivery_result` text;