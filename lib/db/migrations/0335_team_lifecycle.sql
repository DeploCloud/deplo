CREATE TABLE "suspension_running" (
	"kind" text NOT NULL,
	"id" text NOT NULL,
	"team_id" text NOT NULL,
	CONSTRAINT "suspension_running_kind_id_pk" PRIMARY KEY("kind","id")
);
--> statement-breakpoint
CREATE TABLE "team_ceiling_capabilities" (
	"team_id" text NOT NULL,
	"capability" text NOT NULL,
	CONSTRAINT "team_ceiling_capabilities_team_id_capability_pk" PRIMARY KEY("team_id","capability")
);
--> statement-breakpoint
CREATE TABLE "team_ceilings" (
	"team_id" text PRIMARY KEY NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "suspended_reason" text;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "suspended_pay_url" text;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "terminate_after" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "team_closure_grace_days" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "suspension_running" ADD CONSTRAINT "suspension_running_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_ceiling_capabilities" ADD CONSTRAINT "team_ceiling_capabilities_team_id_team_ceilings_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team_ceilings"("team_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_ceilings" ADD CONSTRAINT "team_ceilings_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "suspension_running_team_idx" ON "suspension_running" USING btree ("team_id");