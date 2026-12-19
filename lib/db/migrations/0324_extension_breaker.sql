ALTER TABLE "extension_installations" ADD COLUMN "paused_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "extension_installations" ADD COLUMN "pauses" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "extension_installations" ADD COLUMN "resumed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "extension_runs" ADD COLUMN "failure" text;--> statement-breakpoint
ALTER TABLE "extension_runs" ADD COLUMN "error" text;--> statement-breakpoint
ALTER TABLE "extension_runs" ADD CONSTRAINT "extension_runs_failure_check" CHECK ("extension_runs"."failure" IN ('crash', 'timeout', 'memory', 'exception'));