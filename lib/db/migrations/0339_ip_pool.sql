CREATE TABLE "ip_assignments" (
	"id" text PRIMARY KEY NOT NULL,
	"server_id" text NOT NULL,
	"address" text NOT NULL,
	"team_id" text NOT NULL,
	"team_name" text NOT NULL,
	"app_id" text,
	"app_name" text,
	"billing_client_ref" text,
	"assigned_by" text NOT NULL,
	"assigned_at" timestamp with time zone NOT NULL,
	"released_by" text,
	"released_at" timestamp with time zone,
	"ports_left_on" jsonb
);
--> statement-breakpoint
CREATE TABLE "server_ip_addresses" (
	"server_id" text NOT NULL,
	"address" text NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "server_ip_addresses_server_id_address_pk" PRIMARY KEY("server_id","address"),
	CONSTRAINT "server_ip_addresses_kind_check" CHECK ("server_ip_addresses"."kind" IN ('shared', 'dedicated'))
);
--> statement-breakpoint
ALTER TABLE "server_ip_addresses" ADD CONSTRAINT "server_ip_addresses_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ip_assignments_server_idx" ON "ip_assignments" USING btree ("server_id","address");--> statement-breakpoint
CREATE INDEX "ip_assignments_team_idx" ON "ip_assignments" USING btree ("team_id");