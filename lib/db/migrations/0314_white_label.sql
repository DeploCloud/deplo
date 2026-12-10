CREATE TABLE "instance_branding" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"name" text,
	"logo_light" text,
	"logo_dark" text,
	"icon" text,
	"sender_name" text,
	"sender_address" text,
	"email_signature" text,
	"support_url" text,
	"privacy_url" text,
	"terms_url" text,
	"powered_by" boolean DEFAULT true NOT NULL,
	"docs_links" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "generated_domain_zone" text;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "email_provider" text;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "email_smtp_host" text;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "email_smtp_port" integer;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "email_smtp_user" text;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "email_secret_enc" text;