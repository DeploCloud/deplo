ALTER TABLE "instance_settings" ADD COLUMN "dev_mode" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "dev_mode_branch" text DEFAULT 'main' NOT NULL;