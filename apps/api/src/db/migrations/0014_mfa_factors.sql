CREATE TABLE `mfa_factors` (
	`account_email` text PRIMARY KEY NOT NULL,
	`sealed` text NOT NULL,
	`enabled_at` integer,
	`last_step` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
