ALTER TABLE "apps" DROP COLUMN IF EXISTS "zero_downtime_deploys";
--> statement-breakpoint
ALTER TABLE "instance_settings" DROP COLUMN IF EXISTS "experiment_crons";
--> statement-breakpoint
ALTER TABLE "instance_settings" DROP COLUMN IF EXISTS "experiment_zero_downtime";
--> statement-breakpoint
ALTER TABLE "instance_settings" DROP COLUMN IF EXISTS "experiment_pull_requests";
