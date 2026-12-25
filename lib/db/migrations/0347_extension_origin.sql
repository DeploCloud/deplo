ALTER TABLE "extension_installations" ADD COLUMN "origin" text DEFAULT 'upload' NOT NULL;--> statement-breakpoint
ALTER TABLE "extension_installations" ADD COLUMN "signed_by" text;--> statement-breakpoint
ALTER TABLE "extension_installations" ADD CONSTRAINT "extension_installations_origin_check" CHECK ("extension_installations"."origin" IN ('upload', 'profile'));--> statement-breakpoint
ALTER TABLE "extension_installations" ADD CONSTRAINT "extension_installations_signed_by_check" CHECK ("extension_installations"."signed_by" IN ('production', 'development'));--> statement-breakpoint
ALTER TABLE "extension_installations" ADD CONSTRAINT "extension_installations_profile_signed_check" CHECK ("extension_installations"."origin" <> 'profile' OR "extension_installations"."signed_by" IS NOT NULL);