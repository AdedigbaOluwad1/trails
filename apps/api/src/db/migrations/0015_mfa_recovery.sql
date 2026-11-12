ALTER TABLE `mfa_factors` ADD `recovery_hashes` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `staff` ADD `mfa_reset_at` integer;
