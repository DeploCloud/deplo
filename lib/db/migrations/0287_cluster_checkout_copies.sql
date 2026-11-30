CREATE TABLE "cluster_checkout_copies" (
	"app_id" text NOT NULL,
	"server_id" text NOT NULL,
	"version" text NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cluster_checkout_copies_app_id_server_id_pk" PRIMARY KEY("app_id","server_id")
);
--> statement-breakpoint
ALTER TABLE "cluster_checkout_copies" ADD CONSTRAINT "cluster_checkout_copies_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cluster_checkout_copies" ADD CONSTRAINT "cluster_checkout_copies_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cluster_checkout_copies_server_idx" ON "cluster_checkout_copies" USING btree ("server_id");