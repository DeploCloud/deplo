ALTER TABLE "apps" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN "suspended_reason" text;--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN "suspended_pay_url" text;--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN "terminate_after" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "suspension_running" ADD COLUMN "app_id" text;--> statement-breakpoint
ALTER TABLE "suspension_running" ADD COLUMN "stop_error" text;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "delete_when_empty" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "suspension_running" ADD CONSTRAINT "suspension_running_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "apps_suspended_team_idx" ON "apps" USING btree ("team_id") WHERE "apps"."suspended_at" is not null;--> statement-breakpoint
CREATE INDEX "apps_closing_team_idx" ON "apps" USING btree ("team_id") WHERE "apps"."terminate_after" is not null;