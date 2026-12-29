CREATE TABLE "extension_badges" (
	"installation_id" text NOT NULL,
	"slot" text NOT NULL,
	"app_id" text NOT NULL,
	"label" text NOT NULL,
	"tone" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "extension_badges_installation_id_slot_app_id_pk" PRIMARY KEY("installation_id","slot","app_id"),
	CONSTRAINT "extension_badges_tone_check" CHECK ("extension_badges"."tone" IN ('neutral', 'success', 'warning', 'error'))
);
--> statement-breakpoint
ALTER TABLE "extension_badges" ADD CONSTRAINT "extension_badges_installation_id_extension_installations_id_fk" FOREIGN KEY ("installation_id") REFERENCES "public"."extension_installations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_badges" ADD CONSTRAINT "extension_badges_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "extension_badges_app_idx" ON "extension_badges" USING btree ("app_id");