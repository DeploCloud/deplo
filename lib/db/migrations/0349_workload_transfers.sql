CREATE TABLE "workload_transfers" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"workload_id" text NOT NULL,
	"from_team_id" text NOT NULL,
	"to_team_id" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	CONSTRAINT "workload_transfers_kind_check" CHECK ("workload_transfers"."kind" IN ('app', 'database'))
);
--> statement-breakpoint
CREATE INDEX "workload_transfers_workload_idx" ON "workload_transfers" USING btree ("workload_id","at");--> statement-breakpoint
INSERT INTO "workload_transfers" ("id", "kind", "workload_id", "from_team_id", "to_team_id", "at")
SELECT 'wtr_' || substr(md5("id"), 1, 16), 'app', "id", "team_id", "team_id", now() FROM "apps"
UNION ALL
SELECT 'wtr_' || substr(md5("id"), 1, 16), 'database', "id", "team_id", "team_id", now() FROM "databases";
