CREATE TABLE "team_quotas" (
	"team_id" text PRIMARY KEY NOT NULL,
	"cpu_millis" integer,
	"memory_mb" integer,
	"pids" integer,
	"disk_gb" integer,
	"bandwidth_mbit" integer,
	"max_apps" integer,
	"max_databases" integer,
	"backup_gb" integer,
	"upgrade_url" text,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN "resource_priority" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "databases" ADD COLUMN "resource_priority" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "quota_cpu_overcommit" double precision DEFAULT 4 NOT NULL;--> statement-breakpoint
ALTER TABLE "team_quotas" ADD CONSTRAINT "team_quotas_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;