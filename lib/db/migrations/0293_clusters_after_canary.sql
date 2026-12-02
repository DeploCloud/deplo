CREATE TABLE IF NOT EXISTS "cluster_app_replicas" (
	"app_id" text NOT NULL,
	"server_id" text NOT NULL,
	"role" text NOT NULL,
	"connected" boolean DEFAULT false NOT NULL,
	"synced" boolean DEFAULT false NOT NULL,
	"applied_at" timestamp with time zone,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"relayed" boolean DEFAULT false NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cluster_app_replicas_app_id_server_id_pk" PRIMARY KEY("app_id","server_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_binary_updates" (
	"server_id" text PRIMARY KEY NOT NULL,
	"target_version" text NOT NULL,
	"failure" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"first_failed_at" timestamp with time zone NOT NULL,
	"next_retry_at" timestamp with time zone NOT NULL,
	"last_error" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_checkout_copies" (
	"app_id" text NOT NULL,
	"server_id" text NOT NULL,
	"version" text NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cluster_checkout_copies_app_id_server_id_pk" PRIMARY KEY("app_id","server_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_dns_zones" (
	"id" text PRIMARY KEY NOT NULL,
	"cluster_id" text NOT NULL,
	"name" text NOT NULL,
	"provider_id" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_entrances" (
	"app_id" text PRIMARY KEY NOT NULL,
	"server_id" text NOT NULL,
	"chosen_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_image_copies" (
	"app_id" text NOT NULL,
	"image_ref" text NOT NULL,
	"server_id" text NOT NULL,
	"state" text NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cluster_image_copies_app_id_image_ref_server_id_pk" PRIMARY KEY("app_id","image_ref","server_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_join_requests" (
	"server_id" text PRIMARY KEY NOT NULL,
	"cluster_id" text NOT NULL,
	"requested_by_user_id" text,
	"requested_by_team_id" text,
	"error" text DEFAULT '' NOT NULL,
	"tried_at" timestamp with time zone,
	"requested_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_leader_keys" (
	"cluster_id" text NOT NULL,
	"public_key" text NOT NULL,
	"server_id" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cluster_leader_keys_cluster_id_public_key_pk" PRIMARY KEY("cluster_id","public_key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_members" (
	"server_id" text PRIMARY KEY NOT NULL,
	"cluster_id" text NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"emptying_since" timestamp with time zone,
	"emptying_error" text DEFAULT '' NOT NULL,
	"emptying_workload" text DEFAULT '' NOT NULL,
	"emptying_workload_kind" text DEFAULT '' NOT NULL,
	"emptying_total" integer DEFAULT 0 NOT NULL,
	"emptying_team_id" text,
	"lease_state" text DEFAULT 'ok' NOT NULL,
	"lease_changed_at" timestamp with time zone,
	"ready_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_name_certs" (
	"zone_id" text NOT NULL,
	"name" text NOT NULL,
	"renewer_server_id" text,
	"renewer_lost_at" timestamp with time zone,
	"cert_pem" text,
	"key_enc" text,
	"sha256" text,
	"not_after" timestamp with time zone,
	"issued_at" timestamp with time zone,
	"renewed_at" timestamp with time zone,
	"error" text DEFAULT '' NOT NULL,
	"error_at" timestamp with time zone,
	"ordering" boolean DEFAULT false NOT NULL,
	CONSTRAINT "cluster_name_certs_zone_id_name_pk" PRIMARY KEY("zone_id","name")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_name_servers" (
	"cluster_id" text NOT NULL,
	"position" integer NOT NULL,
	"server_id" text NOT NULL,
	CONSTRAINT "cluster_name_servers_cluster_id_position_pk" PRIMARY KEY("cluster_id","position")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_network_links" (
	"cluster_id" text NOT NULL,
	"server_id" text NOT NULL,
	"peer_server_id" text NOT NULL,
	"path" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cluster_network_links_cluster_id_server_id_peer_server_id_pk" PRIMARY KEY("cluster_id","server_id","peer_server_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_network_peers" (
	"cluster_id" text NOT NULL,
	"server_id" text NOT NULL,
	"public_key" text NOT NULL,
	"port" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cluster_network_peers_cluster_id_server_id_pk" PRIMARY KEY("cluster_id","server_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_teams" (
	"cluster_id" text NOT NULL,
	"team_id" text NOT NULL,
	CONSTRAINT "cluster_teams_cluster_id_team_id_pk" PRIMARY KEY("cluster_id","team_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_warnings" (
	"cluster_id" text NOT NULL,
	"key" text NOT NULL,
	"position" integer NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"start_leader" boolean DEFAULT false NOT NULL,
	"fix_cloudflare_token" boolean DEFAULT false NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cluster_warnings_cluster_id_key_pk" PRIMARY KEY("cluster_id","key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_zone_certs" (
	"zone_id" text PRIMARY KEY NOT NULL,
	"renewer_server_id" text,
	"renewer_lost_at" timestamp with time zone,
	"cert_pem" text,
	"key_enc" text,
	"sha256" text,
	"not_after" timestamp with time zone,
	"issued_at" timestamp with time zone,
	"renewed_at" timestamp with time zone,
	"error" text DEFAULT '' NOT NULL,
	"error_at" timestamp with time zone,
	"ordering" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_zone_states" (
	"cluster_id" text NOT NULL,
	"server_id" text NOT NULL,
	"serving" boolean DEFAULT false NOT NULL,
	"problem" text DEFAULT '' NOT NULL,
	"state" text NOT NULL,
	"heard" integer DEFAULT 0 NOT NULL,
	"geo_sha256" text DEFAULT '' NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cluster_zone_states_cluster_id_server_id_pk" PRIMARY KEY("cluster_id","server_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "clusters" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"all_teams" boolean DEFAULT true NOT NULL,
	"leader_server_id" text,
	"leader_epoch" integer DEFAULT 0 NOT NULL,
	"leader_takeover_at" timestamp with time zone,
	"leader_team_id" text,
	"event_seq" bigint DEFAULT 0 NOT NULL,
	"resume_event_seq" bigint,
	"failover_enabled" boolean DEFAULT true NOT NULL,
	"replication_enabled" boolean DEFAULT true NOT NULL,
	"load_balancing_enabled" boolean DEFAULT true NOT NULL,
	"load_balancing_mode" text DEFAULT 'nearest' NOT NULL,
	"answer_slot_next" integer DEFAULT 0 NOT NULL,
	"answer_max_connections" integer DEFAULT 2048 NOT NULL,
	"answer_max_waiting" integer DEFAULT 128 NOT NULL,
	"dns_answer_ttl" integer DEFAULT 30 NOT NULL,
	"dns_drop_after" integer DEFAULT 10 NOT NULL,
	"dns_wildcard" boolean DEFAULT true NOT NULL,
	"position" integer,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "failover_bundle_pushes" (
	"workload_kind" text NOT NULL,
	"workload_id" text NOT NULL,
	"key_fingerprint" text NOT NULL,
	"deployment_id" text NOT NULL,
	"bundle_enc" text NOT NULL,
	"pushed_at" timestamp with time zone,
	CONSTRAINT "failover_bundle_pushes_workload_kind_workload_id_key_fingerprint_pk" PRIMARY KEY("workload_kind","workload_id","key_fingerprint")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "image_architectures" (
	"image_ref" text NOT NULL,
	"arch" text NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	CONSTRAINT "image_architectures_image_ref_arch_pk" PRIMARY KEY("image_ref","arch")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "workload_placements" (
	"kind" text NOT NULL,
	"workload_id" text NOT NULL,
	"replica" integer DEFAULT 0 NOT NULL,
	"member_server_id" text,
	"epoch" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "workload_placements_kind_workload_id_replica_pk" PRIMARY KEY("kind","workload_id","replica")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app_tunnel_domains" (
	"domain_id" text PRIMARY KEY NOT NULL,
	"app_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"was_tunnel" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"error" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app_tunnels" (
	"app_id" text PRIMARY KEY NOT NULL,
	"provider_id" text NOT NULL,
	"tunnel_id" text NOT NULL,
	"token_enc" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN IF NOT EXISTS "cluster_id" text;
--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN IF NOT EXISTS "answer_slot" integer;
--> statement-breakpoint
ALTER TABLE "apps" ADD COLUMN IF NOT EXISTS "failover_from_backup" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "backup_runs" ADD COLUMN IF NOT EXISTS "path" text;
--> statement-breakpoint
ALTER TABLE "backup_runs" ADD COLUMN IF NOT EXISTS "left_on_server_id" text;
--> statement-breakpoint
ALTER TABLE "backup_runs" ADD COLUMN IF NOT EXISTS "left_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "backups" ADD COLUMN IF NOT EXISTS "base_backup" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "databases" ADD COLUMN IF NOT EXISTS "cluster_id" text;
--> statement-breakpoint
ALTER TABLE "databases" ADD COLUMN IF NOT EXISTS "restore_bytes_per_sec" bigint;
--> statement-breakpoint
ALTER TABLE "databases" ADD COLUMN IF NOT EXISTS "wal_archived_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "databases" ADD COLUMN IF NOT EXISTS "standby" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "databases" ADD COLUMN IF NOT EXISTS "standby_from_cluster" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "databases" ADD COLUMN IF NOT EXISTS "standby_seed" text;
--> statement-breakpoint
ALTER TABLE "pending_teardowns" ADD COLUMN IF NOT EXISTS "drop_set_aside" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "domain_dns_records" ADD COLUMN IF NOT EXISTS "acme_record_id" text;
--> statement-breakpoint
ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS "answers_everywhere" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS "dns_zone_id" text;
--> statement-breakpoint
ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS "acme_cname_seen_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS "cert_challenge" text;
--> statement-breakpoint
ALTER TABLE "domains" ADD COLUMN IF NOT EXISTS "cluster_fallback" text;
--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN IF NOT EXISTS "cluster_leave_pending_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN IF NOT EXISTS "cluster_leader_retire_pending_at" timestamp with time zone;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_app_replicas" ADD CONSTRAINT "cluster_app_replicas_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_app_replicas" ADD CONSTRAINT "cluster_app_replicas_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_binary_updates" ADD CONSTRAINT "cluster_binary_updates_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_checkout_copies" ADD CONSTRAINT "cluster_checkout_copies_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_checkout_copies" ADD CONSTRAINT "cluster_checkout_copies_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_dns_zones" ADD CONSTRAINT "cluster_dns_zones_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_dns_zones" ADD CONSTRAINT "cluster_dns_zones_provider_id_dns_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."dns_providers"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_entrances" ADD CONSTRAINT "cluster_entrances_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_entrances" ADD CONSTRAINT "cluster_entrances_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_image_copies" ADD CONSTRAINT "cluster_image_copies_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_image_copies" ADD CONSTRAINT "cluster_image_copies_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_join_requests" ADD CONSTRAINT "cluster_join_requests_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_join_requests" ADD CONSTRAINT "cluster_join_requests_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_join_requests" ADD CONSTRAINT "cluster_join_requests_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_join_requests" ADD CONSTRAINT "cluster_join_requests_requested_by_team_id_teams_id_fk" FOREIGN KEY ("requested_by_team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_leader_keys" ADD CONSTRAINT "cluster_leader_keys_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_leader_keys" ADD CONSTRAINT "cluster_leader_keys_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_members" ADD CONSTRAINT "cluster_members_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_members" ADD CONSTRAINT "cluster_members_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_members" ADD CONSTRAINT "cluster_members_emptying_team_id_teams_id_fk" FOREIGN KEY ("emptying_team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_name_certs" ADD CONSTRAINT "cluster_name_certs_zone_id_cluster_dns_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."cluster_dns_zones"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_name_certs" ADD CONSTRAINT "cluster_name_certs_renewer_server_id_servers_id_fk" FOREIGN KEY ("renewer_server_id") REFERENCES "public"."servers"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_name_servers" ADD CONSTRAINT "cluster_name_servers_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_name_servers" ADD CONSTRAINT "cluster_name_servers_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_network_links" ADD CONSTRAINT "cluster_network_links_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_network_links" ADD CONSTRAINT "cluster_network_links_peer_server_id_servers_id_fk" FOREIGN KEY ("peer_server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_network_peers" ADD CONSTRAINT "cluster_network_peers_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_teams" ADD CONSTRAINT "cluster_teams_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_teams" ADD CONSTRAINT "cluster_teams_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_warnings" ADD CONSTRAINT "cluster_warnings_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_zone_certs" ADD CONSTRAINT "cluster_zone_certs_zone_id_cluster_dns_zones_id_fk" FOREIGN KEY ("zone_id") REFERENCES "public"."cluster_dns_zones"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_zone_certs" ADD CONSTRAINT "cluster_zone_certs_renewer_server_id_servers_id_fk" FOREIGN KEY ("renewer_server_id") REFERENCES "public"."servers"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "cluster_zone_states" ADD CONSTRAINT "cluster_zone_states_server_id_servers_id_fk" FOREIGN KEY ("server_id") REFERENCES "public"."servers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "clusters" ADD CONSTRAINT "clusters_leader_server_id_servers_id_fk" FOREIGN KEY ("leader_server_id") REFERENCES "public"."servers"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "clusters" ADD CONSTRAINT "clusters_leader_team_id_teams_id_fk" FOREIGN KEY ("leader_team_id") REFERENCES "public"."teams"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "workload_placements" ADD CONSTRAINT "workload_placements_member_server_id_servers_id_fk" FOREIGN KEY ("member_server_id") REFERENCES "public"."servers"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app_tunnel_domains" ADD CONSTRAINT "app_tunnel_domains_domain_id_domains_id_fk" FOREIGN KEY ("domain_id") REFERENCES "public"."domains"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app_tunnel_domains" ADD CONSTRAINT "app_tunnel_domains_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app_tunnel_domains" ADD CONSTRAINT "app_tunnel_domains_provider_id_dns_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."dns_providers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app_tunnels" ADD CONSTRAINT "app_tunnels_app_id_apps_id_fk" FOREIGN KEY ("app_id") REFERENCES "public"."apps"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "app_tunnels" ADD CONSTRAINT "app_tunnels_provider_id_dns_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."dns_providers"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cluster_app_replicas_server_idx" ON "cluster_app_replicas" USING btree ("server_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cluster_checkout_copies_server_idx" ON "cluster_checkout_copies" USING btree ("server_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cluster_dns_zones_name_uq" ON "cluster_dns_zones" USING btree ("name");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cluster_dns_zones_cluster_idx" ON "cluster_dns_zones" USING btree ("cluster_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cluster_image_copies_server_idx" ON "cluster_image_copies" USING btree ("server_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cluster_members_cluster_idx" ON "cluster_members" USING btree ("cluster_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cluster_network_peers_server_idx" ON "cluster_network_peers" USING btree ("server_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cluster_teams_team_idx" ON "cluster_teams" USING btree ("team_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "failover_bundle_pushes_key_idx" ON "failover_bundle_pushes" USING btree ("key_fingerprint");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "workload_placements_member_idx" ON "workload_placements" USING btree ("member_server_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "app_tunnel_domains_app_idx" ON "app_tunnel_domains" USING btree ("app_id");
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "apps" ADD CONSTRAINT "apps_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "backup_runs" ADD CONSTRAINT "backup_runs_left_on_server_id_servers_id_fk" FOREIGN KEY ("left_on_server_id") REFERENCES "public"."servers"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "databases" ADD CONSTRAINT "databases_cluster_id_clusters_id_fk" FOREIGN KEY ("cluster_id") REFERENCES "public"."clusters"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "domains" ADD CONSTRAINT "domains_dns_zone_id_cluster_dns_zones_id_fk" FOREIGN KEY ("dns_zone_id") REFERENCES "public"."cluster_dns_zones"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
