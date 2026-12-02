-- Cron jobs and previews leave Experiments: what the switch kept paused stays off.
UPDATE "apps" SET "cron_enabled" = false WHERE "cron_enabled" AND NOT COALESCE((SELECT "experiment_crons" FROM "instance_settings" WHERE "id" = 'default'), false);
--> statement-breakpoint
UPDATE "databases" SET "cron_enabled" = false WHERE "cron_enabled" AND NOT COALESCE((SELECT "experiment_crons" FROM "instance_settings" WHERE "id" = 'default'), false);
--> statement-breakpoint
UPDATE "apps" SET "preview_enabled" = false WHERE "preview_enabled" AND NOT COALESCE((SELECT "experiment_pull_requests" FROM "instance_settings" WHERE "id" = 'default'), false);
--> statement-breakpoint
-- A rollback to a release that still reads the switches finds both on.
UPDATE "instance_settings" SET "experiment_crons" = true, "experiment_pull_requests" = true;
