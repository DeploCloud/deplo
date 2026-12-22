ALTER TABLE "apps" ADD COLUMN "created_by_extension" text;--> statement-breakpoint
ALTER TABLE "cron_jobs" ADD COLUMN "created_by_extension" text;--> statement-breakpoint
ALTER TABLE "app_previews" ADD COLUMN "approved_by_extension" text;--> statement-breakpoint
ALTER TABLE "deployments" ADD COLUMN "creator_extension" text;--> statement-breakpoint
ALTER TABLE "app_basic_auth_users" ADD COLUMN "created_by_extension" text;--> statement-breakpoint
ALTER TABLE "app_basic_auth_users" ADD COLUMN "updated_by_extension" text;--> statement-breakpoint
ALTER TABLE "env_vars" ADD COLUMN "created_by_extension" text;--> statement-breakpoint
ALTER TABLE "env_vars" ADD COLUMN "updated_by_extension" text;--> statement-breakpoint
ALTER TABLE "security_ignores" ADD COLUMN "created_by_extension" text;