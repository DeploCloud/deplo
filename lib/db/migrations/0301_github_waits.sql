ALTER TABLE "app_previews" ADD COLUMN "comment_pending" text;--> statement-breakpoint
ALTER TABLE "app_previews" ADD COLUMN "comment_pending_detail" text;--> statement-breakpoint
ALTER TABLE "deployments" ADD COLUMN "wait_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "deployments" ADD COLUMN "wait_reason" text;--> statement-breakpoint
ALTER TABLE "deployments" ADD COLUMN "wait_bucket" text;--> statement-breakpoint
ALTER TABLE "deployments" ADD COLUMN "wait_count" integer DEFAULT 0 NOT NULL;