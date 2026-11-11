PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_investigations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text DEFAULT 'ws_demo' NOT NULL,
	`dispute_id` text,
	`case_id` text,
	`outcome_key` text,
	`case_type_version_id` text,
	`pinned_tool_versions_json` text,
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
	FOREIGN KEY (`dispute_id`) REFERENCES `disputes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`case_id`) REFERENCES `cases`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_investigations`("id", "workspace_id", "dispute_id", "case_id", "case_type_version_id", "pinned_tool_versions_json", "attempt", "status", "profile", "model", "outcome", "confidence", "risk_level", "fraud_suspected", "recommended_action", "reasoning", "evidence_json", "customer_message", "policy_disposition", "policy_reasons_json", "evidence_valid", "steps_count", "tokens_in", "tokens_out", "error", "started_at", "finished_at") SELECT "id", "workspace_id", "dispute_id", "case_id", "case_type_version_id", "pinned_tool_versions_json", "attempt", "status", "profile", "model", "outcome", "confidence", "risk_level", "fraud_suspected", "recommended_action", "reasoning", "evidence_json", "customer_message", "policy_disposition", "policy_reasons_json", "evidence_valid", "steps_count", "tokens_in", "tokens_out", "error", "started_at", "finished_at" FROM `investigations`;--> statement-breakpoint
DROP TABLE `investigations`;--> statement-breakpoint
ALTER TABLE `__new_investigations` RENAME TO `investigations`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `investigations_dispute_attempt_idx` ON `investigations` (`dispute_id`,`attempt`);--> statement-breakpoint
CREATE INDEX `investigations_case_attempt_idx` ON `investigations` (`case_id`,`attempt`);