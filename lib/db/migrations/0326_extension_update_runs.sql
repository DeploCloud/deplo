ALTER TABLE "extension_installations" ADD COLUMN "updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "extension_runs" ADD COLUMN "finished_at" timestamp with time zone;