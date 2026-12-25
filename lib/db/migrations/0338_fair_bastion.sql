CREATE TABLE "team_server_usage" (
	"team_id" text NOT NULL,
	"server_id" text NOT NULL,
	"disk_bytes" bigint DEFAULT 0 NOT NULL,
	"counter_id" text DEFAULT '' NOT NULL,
	"counter_in" bigint DEFAULT 0 NOT NULL,
	"counter_out" bigint DEFAULT 0 NOT NULL,
	"sampled_at" timestamp with time zone NOT NULL,
	CONSTRAINT "team_server_usage_team_id_server_id_pk" PRIMARY KEY("team_id","server_id")
);
--> statement-breakpoint
CREATE TABLE "team_traffic" (
	"team_id" text NOT NULL,
	"month" text NOT NULL,
	"bytes_in" bigint DEFAULT 0 NOT NULL,
	"bytes_out" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "team_traffic_team_id_month_pk" PRIMARY KEY("team_id","month")
);
--> statement-breakpoint
CREATE TABLE "team_workload_usage" (
	"workload_id" text PRIMARY KEY NOT NULL,
	"team_id" text NOT NULL,
	"server_id" text NOT NULL,
	"cpu_millis" integer NOT NULL,
	"memory_bytes" bigint NOT NULL,
	"sampled_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team_quotas" ADD COLUMN "disk_warned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "team_quotas" ADD COLUMN "backup_warned" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "team_server_usage" ADD CONSTRAINT "team_server_usage_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_server_usage" ADD CONSTRAINT "team_server_usage_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_traffic" ADD CONSTRAINT "team_traffic_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_workload_usage" ADD CONSTRAINT "team_workload_usage_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_workload_usage_team_idx" ON "team_workload_usage" USING btree ("team_id");