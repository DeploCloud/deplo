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
CREATE INDEX "workload_transfers_workload_idx" ON "workload_transfers" USING btree ("workload_id","at");