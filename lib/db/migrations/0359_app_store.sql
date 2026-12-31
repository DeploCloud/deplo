CREATE TABLE "app_store_installs" (
	"app_id" text PRIMARY KEY NOT NULL,
	"template_slug" text NOT NULL,
	"variant_slug" text NOT NULL,
	"release" integer NOT NULL,
	"version" text NOT NULL,
	"auto_update" boolean DEFAULT true NOT NULL,
	"held_release" integer,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_store_update_changes" (
	"update_id" text NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"content_before" text,
	CONSTRAINT "app_store_update_changes_update_id_kind_name_pk" PRIMARY KEY("update_id","kind","name")
);
--> statement-breakpoint
CREATE TABLE "app_store_updates" (
	"id" text PRIMARY KEY NOT NULL,
	"app_id" text NOT NULL,
	"team_id" text NOT NULL,
	"from_release" integer NOT NULL,
	"from_version" text NOT NULL,
	"to_release" integer NOT NULL,
	"to_version" text NOT NULL,
	"automatic" boolean NOT NULL,
	"status" text NOT NULL,
	"phase" text,
	"error" text,
	"created_by_user_id" text,
	"was_running" boolean NOT NULL,
	"server_id" text,
	"object_key" text,
	"sha256" text,
	"size_bytes" bigint,
	"identity_enc" text,
	"archive_deleted_at" timestamp with time zone,
	"compose_before" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"heartbeat_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "backup_runs" ADD COLUMN "store_release" integer;--> statement-breakpoint
ALTER TABLE "app_store_installs" ADD CONSTRAINT "app_store_installs_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_store_update_changes" ADD CONSTRAINT "app_store_update_changes_update_id_app_store_updates_id_fk" FOREIGN KEY ("update_id") REFERENCES "public"."app_store_updates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_store_updates" ADD CONSTRAINT "app_store_updates_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_store_updates" ADD CONSTRAINT "app_store_updates_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_store_updates" ADD CONSTRAINT "app_store_updates_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_store_updates" ADD CONSTRAINT "app_store_updates_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_store_updates_app_started_idx" ON "app_store_updates" USING btree ("app_id","started_at");--> statement-breakpoint
CREATE INDEX "app_store_updates_team_idx" ON "app_store_updates" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "app_store_updates_server_idx" ON "app_store_updates" USING btree ("server_id");--> statement-breakpoint
CREATE INDEX "app_store_updates_created_by_idx" ON "app_store_updates" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "app_store_updates_running_uq" ON "app_store_updates" USING btree ("app_id") WHERE "app_store_updates"."status" = 'running';