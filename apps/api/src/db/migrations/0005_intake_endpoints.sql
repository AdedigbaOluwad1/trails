CREATE TABLE `intake_endpoints` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`case_type_key` text NOT NULL,
	`mapping_json` text NOT NULL,
	`idempotency_path` text,
	`event_filter_json` text,
	`secret_ciphertext` text NOT NULL,
	`secret_iv` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `intake_endpoints_workspace_name_uniq` ON `intake_endpoints` (`workspace_id`,`name`);