CREATE TABLE "extension_installations" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"version" text NOT NULL,
	"manifest" jsonb NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"installed_by" text,
	"installed_at" timestamp with time zone NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "extension_installations_status_check" CHECK ("extension_installations"."status" IN ('active', 'incompatible', 'removed')),
	CONSTRAINT "extension_installations_removed_check" CHECK (("extension_installations"."status" = 'removed') = ("extension_installations"."removed_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "extension_installations" ADD CONSTRAINT "extension_installations_installed_by_users_id_fk" FOREIGN KEY ("installed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "extension_installations_live_slug_idx" ON "extension_installations" USING btree ("slug") WHERE "extension_installations"."status" <> 'removed';