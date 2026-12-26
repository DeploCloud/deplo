CREATE TABLE "server_ip_subnets" (
	"server_id" text NOT NULL,
	"cidr" text NOT NULL,
	"use" text NOT NULL,
	"team_id" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "server_ip_subnets_server_id_cidr_pk" PRIMARY KEY("server_id","cidr"),
	CONSTRAINT "server_ip_subnets_use_check" CHECK ("server_ip_subnets"."use" IN ('shared', 'dedicated', 'team'))
);
--> statement-breakpoint
ALTER TABLE "server_ip_addresses" DROP CONSTRAINT "server_ip_addresses_kind_check";--> statement-breakpoint
ALTER TABLE "server_ip_subnets" ADD CONSTRAINT "server_ip_subnets_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "server_ip_subnets" ADD CONSTRAINT "server_ip_subnets_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "server_ip_subnets_team_idx" ON "server_ip_subnets" USING btree ("team_id");--> statement-breakpoint
ALTER TABLE "server_ip_addresses" ADD CONSTRAINT "server_ip_addresses_kind_check" CHECK ("server_ip_addresses"."kind" IN ('shared', 'dedicated', 'left_out'));