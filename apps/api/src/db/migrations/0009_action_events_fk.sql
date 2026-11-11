PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_action_events` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`action_id` text NOT NULL,
	`seq` integer NOT NULL,
	`state` text NOT NULL,
	`actor` text NOT NULL,
	`reason` text,
	`payload_hash` text NOT NULL,
	`ledger_entry_id` text,
	`detail_json` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`action_id`) REFERENCES `actions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`ledger_entry_id`) REFERENCES `ledger_entries`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_action_events`(`id`, `workspace_id`, `action_id`, `seq`, `state`, `actor`, `reason`, `payload_hash`, `ledger_entry_id`, `detail_json`, `created_at`) SELECT `id`, `workspace_id`, `action_id`, `seq`, `state`, `actor`, `reason`, `payload_hash`, `ledger_entry_id`, `detail_json`, `created_at` FROM `action_events`;
--> statement-breakpoint
DROP TABLE `action_events`;--> statement-breakpoint
ALTER TABLE `__new_action_events` RENAME TO `action_events`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `action_events_action_seq_uniq` ON `action_events` (`action_id`,`seq`);
