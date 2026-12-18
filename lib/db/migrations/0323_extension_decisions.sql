CREATE TABLE "extension_decisions" (
	"id" text PRIMARY KEY NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "extension_decisions_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"run_id" text NOT NULL,
	"team_id" text,
	"superficial" boolean DEFAULT false NOT NULL,
	"action" text NOT NULL,
	"capability" text,
	"user_permission" text,
	"decision" text NOT NULL,
	"reason" text,
	"target" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "extension_decisions_decision_check" CHECK ("extension_decisions"."decision" IN ('allow', 'deny')),
	CONSTRAINT "extension_decisions_reason_check" CHECK (("extension_decisions"."decision" = 'deny') = ("extension_decisions"."reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "extension_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"installation_id" text NOT NULL,
	"team_id" text,
	"triggered_by_user" text,
	"trigger" text NOT NULL,
	"main_action" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	CONSTRAINT "extension_runs_trigger_check" CHECK ("extension_runs"."trigger" IN ('ui', 'cron', 'event', 'webhook', 'install'))
);
--> statement-breakpoint
ALTER TABLE "extension_decisions" ADD CONSTRAINT "extension_decisions_run_id_extension_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."extension_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_runs" ADD CONSTRAINT "extension_runs_installation_id_extension_installations_id_fk" FOREIGN KEY ("installation_id") REFERENCES "public"."extension_installations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "extension_decisions_run_idx" ON "extension_decisions" USING btree ("run_id","seq");--> statement-breakpoint
CREATE INDEX "extension_decisions_team_created_idx" ON "extension_decisions" USING btree ("team_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "extension_runs_installation_idx" ON "extension_runs" USING btree ("installation_id","started_at" DESC NULLS LAST);