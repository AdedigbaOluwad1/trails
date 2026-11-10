CREATE TABLE `agent_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`investigation_id` text NOT NULL,
	`seq` integer NOT NULL,
	`kind` text NOT NULL,
	`tool_name` text,
	`input_json` text NOT NULL,
	`output_json` text NOT NULL,
	`latency_ms` integer DEFAULT 0 NOT NULL,
	`prev_hash` text NOT NULL,
	`hash` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`investigation_id`) REFERENCES `investigations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agent_steps_investigation_seq_uniq` ON `agent_steps` (`investigation_id`,`seq`);--> statement-breakpoint
CREATE TABLE `analyst_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`dispute_id` text NOT NULL,
	`actor_email` text NOT NULL,
	`action` text NOT NULL,
	`override_action` text,
	`reason` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`dispute_id`) REFERENCES `disputes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `config` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` integer NOT NULL,
	`updated_by` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `customers` (
	`id` text PRIMARY KEY NOT NULL,
	`full_name` text NOT NULL,
	`phone_masked` text NOT NULL,
	`segment` text NOT NULL,
	`account_age_days` integer NOT NULL,
	`risk_profile` text NOT NULL,
	`home_city` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `demo_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`transaction_id` text NOT NULL,
	`reason_code` text NOT NULL,
	`customer_notes` text,
	`expected_classified_type` text NOT NULL,
	`expected_disposition` text NOT NULL,
	`consumed_dispute_id` text,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`consumed_dispute_id`) REFERENCES `disputes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `devices` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`fingerprint` text NOT NULL,
	`label` text NOT NULL,
	`trusted` integer DEFAULT false NOT NULL,
	`first_seen_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`last_city` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `disputes` (
	`id` text PRIMARY KEY NOT NULL,
	`transaction_id` text NOT NULL,
	`customer_id` text NOT NULL,
	`reason_code` text NOT NULL,
	`customer_notes` text,
	`amount_minor` integer NOT NULL,
	`classified_type` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`resolution_action` text,
	`resolved_by` text,
	`resolved_at` integer,
	`sla_due_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `disputes_status_created_idx` ON `disputes` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `disputes_sla_due_idx` ON `disputes` (`sla_due_at`);--> statement-breakpoint
CREATE TABLE `investigations` (
	`id` text PRIMARY KEY NOT NULL,
	`dispute_id` text NOT NULL,
	`attempt` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'running' NOT NULL,
	`profile` text NOT NULL,
	`model` text NOT NULL,
	`outcome` text,
	`confidence` real,
	`risk_level` text,
	`fraud_suspected` integer DEFAULT false NOT NULL,
	`recommended_action` text,
	`reasoning` text,
	`evidence_json` text,
	`customer_message` text,
	`policy_disposition` text,
	`policy_reasons_json` text,
	`evidence_valid` integer DEFAULT false NOT NULL,
	`steps_count` integer DEFAULT 0 NOT NULL,
	`tokens_in` integer DEFAULT 0 NOT NULL,
	`tokens_out` integer DEFAULT 0 NOT NULL,
	`error` text,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`dispute_id`) REFERENCES `disputes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `investigations_dispute_attempt_idx` ON `investigations` (`dispute_id`,`attempt`);--> statement-breakpoint
CREATE TABLE `ledger_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`transaction_id` text NOT NULL,
	`entry_type` text NOT NULL,
	`account_ref` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`memo` text DEFAULT '' NOT NULL,
	`posted_at` integer NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ledger_entries_transaction_idx` ON `ledger_entries` (`transaction_id`);--> statement-breakpoint
CREATE TABLE `merchants` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`country` text NOT NULL,
	`dispute_rate_bps` integer DEFAULT 0 NOT NULL,
	`flagged` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settlements` (
	`id` text PRIMARY KEY NOT NULL,
	`transaction_id` text NOT NULL,
	`status` text NOT NULL,
	`failure_reason` text,
	`settled_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `settlements_transaction_uniq` ON `settlements` (`transaction_id`);--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`reference` text NOT NULL,
	`customer_id` text NOT NULL,
	`merchant_id` text,
	`counterparty_name` text,
	`counterparty_bank` text,
	`type` text NOT NULL,
	`channel` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text DEFAULT 'NGN' NOT NULL,
	`status` text NOT NULL,
	`device_id` text,
	`city` text NOT NULL,
	`ip_country` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_reference_unique` ON `transactions` (`reference`);--> statement-breakpoint
CREATE INDEX `transactions_customer_created_idx` ON `transactions` (`customer_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `transactions_merchant_amount_created_idx` ON `transactions` (`merchant_id`,`amount_minor`,`created_at`);