CREATE TABLE "pending_backup_sweeps" (
	"id" text PRIMARY KEY NOT NULL,
	"sweep_enc" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "domain_dns_records" ADD COLUMN "address" text;--> statement-breakpoint
CREATE INDEX "deployments_created_idx" ON "deployments" USING btree ("created_at","seq");