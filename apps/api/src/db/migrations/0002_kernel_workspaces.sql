CREATE TABLE `action_events` (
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
CREATE UNIQUE INDEX `action_events_action_seq_uniq` ON `action_events` (`action_id`,`seq`);
--> statement-breakpoint
CREATE TABLE `actions` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`case_id` text NOT NULL,
	`investigation_id` text,
	`action_key` text NOT NULL,
	`outcome` text NOT NULL,
	`params_json` text NOT NULL,
	`payload_hash` text NOT NULL,
	`amount_minor` integer,
	`requires_approval` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `cases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`investigation_id`) REFERENCES `investigations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `actions_case_key_uniq` ON `actions` (`case_id`,`action_key`);
--> statement-breakpoint
CREATE INDEX `actions_workspace_created_idx` ON `actions` (`workspace_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `api_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`key_prefix` text NOT NULL,
	`key_hash` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	`revoked_at` integer,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_keys_hash_uniq` ON `api_keys` (`key_hash`);
--> statement-breakpoint
CREATE INDEX `api_keys_workspace_idx` ON `api_keys` (`workspace_id`);
--> statement-breakpoint
CREATE TABLE `break_glass_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`operator_email` text NOT NULL,
	`case_ids_json` text NOT NULL,
	`reason` text NOT NULL,
	`requested_by` text NOT NULL,
	`confirmed_by` text,
	`starts_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `break_glass_workspace_expires_idx` ON `break_glass_grants` (`workspace_id`,`expires_at`);
--> statement-breakpoint
CREATE TABLE `case_type_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`case_type_id` text NOT NULL,
	`version` integer NOT NULL,
	`definition_json` text NOT NULL,
	`definition_hash` text NOT NULL,
	`published_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_type_id`) REFERENCES `case_types`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `case_type_versions_type_version_uniq` ON `case_type_versions` (`case_type_id`,`version`);
--> statement-breakpoint
CREATE TABLE `case_types` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`current_version_id` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `case_types_workspace_key_uniq` ON `case_types` (`workspace_id`,`key`);
--> statement-breakpoint
CREATE TABLE `cases` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`case_type_id` text NOT NULL,
	`case_type_version_id` text NOT NULL,
	`external_ref` text,
	`idempotency_key` text,
	`intake_json` text NOT NULL,
	`amount_minor` integer,
	`state` text DEFAULT 'queued' NOT NULL,
	`resolved_by` text,
	`resolved_at` integer,
	`due_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_type_id`) REFERENCES `case_types`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_type_version_id`) REFERENCES `case_type_versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cases_workspace_idempotency_uniq` ON `cases` (`workspace_id`,`idempotency_key`);
--> statement-breakpoint
CREATE INDEX `cases_workspace_state_created_idx` ON `cases` (`workspace_id`,`state`,`created_at`);
--> statement-breakpoint
CREATE INDEX `cases_workspace_due_idx` ON `cases` (`workspace_id`,`due_at`);
--> statement-breakpoint
CREATE TABLE `connections` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`base_url` text NOT NULL,
	`allowed_hosts_json` text NOT NULL,
	`auth_type` text DEFAULT 'none' NOT NULL,
	`auth_header_name` text,
	`secret_ciphertext` text,
	`secret_iv` text,
	`secret_updated_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `connections_workspace_name_uniq` ON `connections` (`workspace_id`,`name`);
--> statement-breakpoint
CREATE TABLE `ledger_anchors` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`block_id` text NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`reference` text,
	`head_hash` text NOT NULL,
	`detail` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`block_id`) REFERENCES `ledger_blocks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ledger_anchors_block_idx` ON `ledger_anchors` (`block_id`);
--> statement-breakpoint
CREATE TABLE `ledger_blocks` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`block_no` integer NOT NULL,
	`prev_block_hash` text NOT NULL,
	`first_ws_seq` integer NOT NULL,
	`last_ws_seq` integer NOT NULL,
	`entry_count` integer NOT NULL,
	`merkle_root` text NOT NULL,
	`encoding_version` integer DEFAULT 1 NOT NULL,
	`sealed_at` integer NOT NULL,
	`hash` text NOT NULL,
	`signature` text NOT NULL,
	`signing_key_id` text NOT NULL,
	`signing_algorithm` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_blocks_workspace_no_uniq` ON `ledger_blocks` (`workspace_id`,`block_no`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_blocks_workspace_first_seq_uniq` ON `ledger_blocks` (`workspace_id`,`first_ws_seq`);
--> statement-breakpoint
ALTER TABLE `ledger_entries` RENAME TO `bank_ledger_entries`;
--> statement-breakpoint
DROP INDEX `ledger_entries_transaction_idx`;
--> statement-breakpoint
CREATE INDEX `bank_ledger_entries_transaction_idx` ON `bank_ledger_entries` (`transaction_id`);
--> statement-breakpoint
CREATE TABLE `ledger_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`case_id` text,
	`investigation_id` text,
	`seq` integer,
	`ws_seq` integer NOT NULL,
	`kind` text NOT NULL,
	`tool` text,
	`tool_version_id` text,
	`input_json` text DEFAULT '{}' NOT NULL,
	`output_json` text DEFAULT '{}' NOT NULL,
	`input_hash` text NOT NULL,
	`output_hash` text NOT NULL,
	`payload_hash` text NOT NULL,
	`prev_hash` text NOT NULL,
	`ws_prev_hash` text NOT NULL,
	`hash` text NOT NULL,
	`encoding_version` integer DEFAULT 1 NOT NULL,
	`latency_ms` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `cases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`investigation_id`) REFERENCES `investigations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tool_version_id`) REFERENCES `tool_versions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_entries_workspace_seq_uniq` ON `ledger_entries` (`workspace_id`,`ws_seq`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ledger_entries_case_seq_uniq` ON `ledger_entries` (`case_id`,`seq`);
--> statement-breakpoint
CREATE INDEX `ledger_entries_investigation_idx` ON `ledger_entries` (`investigation_id`);
--> statement-breakpoint
CREATE TABLE `platform_counters` (
	`workspace_id` text NOT NULL,
	`metric` text NOT NULL,
	`period` text NOT NULL,
	`value` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`workspace_id`, `metric`, `period`),
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `tool_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`tool_id` text NOT NULL,
	`version` integer NOT NULL,
	`definition_json` text NOT NULL,
	`definition_hash` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tool_id`) REFERENCES `tools`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tool_versions_tool_version_uniq` ON `tool_versions` (`tool_id`,`version`);
--> statement-breakpoint
CREATE TABLE `tools` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`current_version_id` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tools_workspace_name_uniq` ON `tools` (`workspace_id`,`name`);
--> statement-breakpoint
CREATE TABLE `webhook_endpoints` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`events_json` text NOT NULL,
	`secret_ciphertext` text NOT NULL,
	`secret_iv` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `webhook_endpoints_workspace_name_uniq` ON `webhook_endpoints` (`workspace_id`,`name`);
--> statement-breakpoint
CREATE TABLE `workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`plan` text DEFAULT 'pilot' NOT NULL,
	`region` text DEFAULT 'ng' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`auto_resolve_enabled` integer DEFAULT false NOT NULL,
	`auto_execute_enabled` integer DEFAULT false NOT NULL,
	`shadow_mode` integer DEFAULT true NOT NULL,
	`daily_amount_cap_minor` integer,
	`daily_action_limit` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `workspaces` (`id`, `name`, `slug`, `plan`, `region`, `status`, `auto_resolve_enabled`, `auto_execute_enabled`, `shadow_mode`, `created_at`, `updated_at`) VALUES ('ws_demo', 'Demo bank', 'demo-bank', 'demo', 'ng', 'active', 0, 0, 1, 0, 0);
--> statement-breakpoint
CREATE UNIQUE INDEX `workspaces_slug_uniq` ON `workspaces` (`slug`);
--> statement-breakpoint
ALTER TABLE `access_events` ADD `workspace_id` text DEFAULT 'ws_demo' NOT NULL;
--> statement-breakpoint
ALTER TABLE `agent_steps` ADD `workspace_id` text DEFAULT 'ws_demo' NOT NULL;
--> statement-breakpoint
ALTER TABLE `analyst_actions` ADD `workspace_id` text DEFAULT 'ws_demo' NOT NULL;
--> statement-breakpoint
ALTER TABLE `config` ADD `workspace_id` text DEFAULT 'ws_demo' NOT NULL;
--> statement-breakpoint
ALTER TABLE `demo_cases` ADD `workspace_id` text DEFAULT 'ws_demo' NOT NULL;
--> statement-breakpoint
ALTER TABLE `disputes` ADD `workspace_id` text DEFAULT 'ws_demo' NOT NULL;
--> statement-breakpoint
CREATE INDEX `disputes_workspace_idx` ON `disputes` (`workspace_id`);
--> statement-breakpoint
ALTER TABLE `investigations` ADD `workspace_id` text DEFAULT 'ws_demo' NOT NULL;
--> statement-breakpoint
ALTER TABLE `investigations` ADD `case_id` text REFERENCES cases(id);
--> statement-breakpoint
ALTER TABLE `investigations` ADD `case_type_version_id` text;
--> statement-breakpoint
ALTER TABLE `investigations` ADD `pinned_tool_versions_json` text;
--> statement-breakpoint
ALTER TABLE `staff` ADD `workspace_id` text DEFAULT 'ws_demo' NOT NULL;
