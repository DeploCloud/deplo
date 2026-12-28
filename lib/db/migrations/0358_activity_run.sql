ALTER TABLE "activities" ADD COLUMN "run_id" text;--> statement-breakpoint
CREATE INDEX "activities_run_idx" ON "activities" USING btree ("run_id") WHERE "activities"."run_id" IS NOT NULL;