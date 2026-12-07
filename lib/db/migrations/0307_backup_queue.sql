ALTER TABLE "backups" ADD COLUMN "queued_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "backups" ADD COLUMN "second_try" boolean DEFAULT false NOT NULL;