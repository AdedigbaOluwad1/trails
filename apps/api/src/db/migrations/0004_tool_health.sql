CREATE TABLE `tool_checks` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`tool_id` text NOT NULL,
	`tool_version_id` text NOT NULL,
	`checked_at` integer NOT NULL,
	`ok` integer NOT NULL,
	`latency_ms` integer,
	`drift` integer DEFAULT false NOT NULL,
	`error` text,
	`source` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tool_id`) REFERENCES `tools`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `tool_checks_tool_checked_idx` ON `tool_checks` (`tool_id`,`checked_at`);--> statement-breakpoint
CREATE TABLE `tool_health` (
	`tool_id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`state` text DEFAULT 'unknown' NOT NULL,
	`latency_ms` integer,
	`last_checked_at` integer,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	`consecutive_passes` integer DEFAULT 0 NOT NULL,
	`drift` integer DEFAULT false NOT NULL,
	`drift_detail` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tool_id`) REFERENCES `tools`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
