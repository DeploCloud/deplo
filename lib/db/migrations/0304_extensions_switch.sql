DROP TABLE "instance_extensions" CASCADE;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "extensions_enabled" boolean DEFAULT false NOT NULL;