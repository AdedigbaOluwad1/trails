CREATE TABLE `__new_config` (
	`workspace_id` text DEFAULT 'ws_demo' NOT NULL,
	`key` text NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by` text NOT NULL,
	PRIMARY KEY(`workspace_id`, `key`)
);
--> statement-breakpoint
INSERT INTO `__new_config`("workspace_id", "key", "value_json", "updated_at", "updated_by") SELECT "workspace_id", "key", "value_json", "updated_at", "updated_by" FROM `config`;--> statement-breakpoint
DROP TABLE `config`;--> statement-breakpoint
ALTER TABLE `__new_config` RENAME TO `config`;
