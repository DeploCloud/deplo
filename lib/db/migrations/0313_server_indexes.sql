CREATE INDEX "apps_server_idx" ON "apps" USING btree ("server_id");--> statement-breakpoint
CREATE INDEX "databases_server_idx" ON "databases" USING btree ("server_id");