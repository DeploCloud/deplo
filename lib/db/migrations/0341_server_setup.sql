CREATE TABLE "server_reach_probes" (
	"server_id" text NOT NULL,
	"position" integer NOT NULL,
	"target" text NOT NULL,
	"address" text NOT NULL,
	"port" integer NOT NULL,
	"reachable" boolean NOT NULL,
	"expected" boolean NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "server_reach_probes_server_id_position_pk" PRIMARY KEY("server_id","position")
);
--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "smtp_open" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "connection_log_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "access_log_days" integer DEFAULT 90 NOT NULL;--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN "accept_shared_user_ids" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "server_reach_probes" ADD CONSTRAINT "server_reach_probes_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;