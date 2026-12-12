CREATE INDEX "session_user_id_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "backup_runs_backup_idx" ON "backup_runs" USING btree ("backup_id");--> statement-breakpoint
CREATE INDEX "backups_team_idx" ON "backups" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "cron_runs_team_idx" ON "cron_runs" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "deployments_creator_user_idx" ON "deployments" USING btree ("creator_user_id");--> statement-breakpoint
CREATE INDEX "folders_team_idx" ON "folders" USING btree ("team_id");