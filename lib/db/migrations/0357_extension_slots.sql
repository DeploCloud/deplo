ALTER TABLE "extension_badges" DROP CONSTRAINT "extension_badges_installation_id_slot_app_id_pk";--> statement-breakpoint
ALTER TABLE "extension_badges" ALTER COLUMN "app_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "extension_badges" ALTER COLUMN "label" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "extension_badges" ALTER COLUMN "tone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "extension_badges" ADD COLUMN "deployment_id" text;--> statement-breakpoint
ALTER TABLE "extension_badges" ADD COLUMN "domain_id" text;--> statement-breakpoint
ALTER TABLE "extension_badges" ADD COLUMN "database_id" text;--> statement-breakpoint
ALTER TABLE "extension_badges" ADD COLUMN "server_id" text;--> statement-breakpoint
ALTER TABLE "extension_badges" ADD COLUMN "rows" jsonb;--> statement-breakpoint
ALTER TABLE "extension_badges" ADD COLUMN "points" jsonb;--> statement-breakpoint
ALTER TABLE "extension_badges" ADD CONSTRAINT "extension_badges_deployment_id_deployments_id_fk" FOREIGN KEY ("deployment_id") REFERENCES "public"."deployments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_badges" ADD CONSTRAINT "extension_badges_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_badges" ADD CONSTRAINT "extension_badges_database_id_databases_id_fk" FOREIGN KEY ("database_id") REFERENCES "public"."databases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_badges" ADD CONSTRAINT "extension_badges_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "extension_badges_app_uq" ON "extension_badges" USING btree ("installation_id","slot","app_id");--> statement-breakpoint
CREATE UNIQUE INDEX "extension_badges_deployment_uq" ON "extension_badges" USING btree ("installation_id","slot","deployment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "extension_badges_domain_uq" ON "extension_badges" USING btree ("installation_id","slot","domain_id");--> statement-breakpoint
CREATE UNIQUE INDEX "extension_badges_database_uq" ON "extension_badges" USING btree ("installation_id","slot","database_id");--> statement-breakpoint
CREATE INDEX "extension_badges_deployment_idx" ON "extension_badges" USING btree ("deployment_id");--> statement-breakpoint
CREATE INDEX "extension_badges_domain_idx" ON "extension_badges" USING btree ("domain_id");--> statement-breakpoint
CREATE INDEX "extension_badges_database_idx" ON "extension_badges" USING btree ("database_id");--> statement-breakpoint
CREATE INDEX "extension_badges_server_idx" ON "extension_badges" USING btree ("server_id");--> statement-breakpoint
ALTER TABLE "extension_badges" ADD CONSTRAINT "extension_badges_subject_check" CHECK (num_nonnulls("extension_badges"."app_id", "extension_badges"."deployment_id", "extension_badges"."domain_id", "extension_badges"."database_id", "extension_badges"."server_id") = 1);