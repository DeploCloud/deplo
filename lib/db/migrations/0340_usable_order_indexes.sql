DROP INDEX IF EXISTS "activities_team_created_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "activities_actor_created_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "backup_destination_team_created_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "backup_runs_team_started_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "cron_runs_job_seq_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "deployments_app_created_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "deployments_preview_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "docker_cleanup_runs_server_started_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "extension_decisions_team_created_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "extension_runs_installation_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "registries_team_created_idx";--> statement-breakpoint
DROP INDEX IF EXISTS "migration_runs_team_started_idx";--> statement-breakpoint
CREATE INDEX "activities_created_idx" ON "activities" USING btree ("created_at","seq");--> statement-breakpoint
CREATE INDEX "extension_runs_failed_idx" ON "extension_runs" USING btree ("installation_id","started_at") WHERE "extension_runs"."failure" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "activities_team_created_idx" ON "activities" USING btree ("team_id","created_at","seq");--> statement-breakpoint
CREATE INDEX "activities_actor_created_idx" ON "activities" USING btree ("actor_user_id","created_at");--> statement-breakpoint
CREATE INDEX "backup_destination_team_created_idx" ON "backup_destination" USING btree ("team_id","created_at");--> statement-breakpoint
CREATE INDEX "backup_runs_team_started_idx" ON "backup_runs" USING btree ("team_id","started_at","seq");--> statement-breakpoint
CREATE INDEX "cron_runs_job_seq_idx" ON "cron_runs" USING btree ("job_id","seq");--> statement-breakpoint
CREATE INDEX "deployments_app_created_idx" ON "deployments" USING btree ("app_id","created_at","seq");--> statement-breakpoint
CREATE INDEX "deployments_preview_idx" ON "deployments" USING btree ("preview_id","created_at","seq");--> statement-breakpoint
CREATE INDEX "docker_cleanup_runs_server_started_idx" ON "docker_cleanup_runs" USING btree ("server_id","started_at","seq");--> statement-breakpoint
CREATE INDEX "extension_decisions_team_created_idx" ON "extension_decisions" USING btree ("team_id","created_at");--> statement-breakpoint
CREATE INDEX "extension_runs_installation_idx" ON "extension_runs" USING btree ("installation_id","started_at");--> statement-breakpoint
CREATE INDEX "registries_team_created_idx" ON "registries" USING btree ("team_id","created_at");--> statement-breakpoint
CREATE INDEX "migration_runs_team_started_idx" ON "migration_runs" USING btree ("team_id","started_at","seq");