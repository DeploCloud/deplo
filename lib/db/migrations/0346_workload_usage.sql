CREATE TABLE "workload_server_usage" (
	"workload_id" text NOT NULL,
	"server_id" text NOT NULL,
	"team_id" text NOT NULL,
	"disk_bytes" bigint,
	"counter_id" text DEFAULT '' NOT NULL,
	"counter_in" bigint DEFAULT 0 NOT NULL,
	"counter_out" bigint DEFAULT 0 NOT NULL,
	"sampled_at" timestamp with time zone NOT NULL,
	CONSTRAINT "workload_server_usage_workload_id_server_id_pk" PRIMARY KEY("workload_id","server_id")
);
--> statement-breakpoint
CREATE TABLE "workload_traffic" (
	"team_id" text NOT NULL,
	"workload_id" text NOT NULL,
	"month" text NOT NULL,
	"bytes_in" bigint DEFAULT 0 NOT NULL,
	"bytes_out" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "workload_traffic_team_id_workload_id_month_pk" PRIMARY KEY("team_id","workload_id","month")
);
--> statement-breakpoint
ALTER TABLE "workload_server_usage" ADD CONSTRAINT "workload_server_usage_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workload_server_usage" ADD CONSTRAINT "workload_server_usage_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workload_traffic" ADD CONSTRAINT "workload_traffic_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workload_server_usage_team_idx" ON "workload_server_usage" USING btree ("team_id");