ALTER TABLE "users" ADD COLUMN "v1_seen" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
-- Who is already here sees the 1.0 news once; a fresh install has nobody to mark.
UPDATE "users" SET "v1_seen" = false;
