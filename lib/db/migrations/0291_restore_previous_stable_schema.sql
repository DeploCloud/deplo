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
	"server_id" text PRIMARY KEY,
	"target_version" text NOT NULL,
	"failure" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"first_failed_at" timestamp with time zone NOT NULL,
	"next_retry_at" timestamp with time zone NOT NULL,
	"last_error" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_dns_zones" (
	"id" text PRIMARY KEY,
	"cluster_id" text NOT NULL,
	"name" text NOT NULL,
	"provider_id" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cluster_entrances" (
	"app_id" text PRIMARY KEY,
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
	"server_id" text PRIMARY KEY,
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
	"server_id" text PRIMARY KEY,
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
	"zone_id" text PRIMARY KEY,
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
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"all_teams" boolean DEFAULT true NOT NULL,
	"leader_server_id" text,
	"leader_epoch" integer DEFAULT 0 NOT NULL,
	"leader_takeover_at" timestamp with time zone,
	"leader_team_id" text,
	"event_seq" bigint DEFAULT 0 NOT NULL,
	"resume_event_seq" bigint,
	"failover_enabled" boolean DEFAULT true NOT NULL,
	"replication_enabled" boolean DEFAULT false NOT NULL,
	"load_balancing_enabled" boolean DEFAULT false NOT NULL,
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
CREATE TABLE IF NOT EXISTS "app_tunnel_domains" (
	"domain_id" text PRIMARY KEY,
	"app_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"was_tunnel" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"error" text,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "app_tunnels" (
	"app_id" text PRIMARY KEY,
	"provider_id" text NOT NULL,
	"tunnel_id" text NOT NULL,
	"token_enc" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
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
ALTER TABLE "instance_settings" ADD COLUMN IF NOT EXISTS "experiment_clusters" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "server_addresses" (
	"server_id" text NOT NULL,
	"address" text NOT NULL,
	"origin" text NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	"checked_at" timestamp with time zone,
	"proven_at" timestamp with time zone,
	"failing_since" timestamp with time zone,
	"problem" text DEFAULT '' NOT NULL,
	CONSTRAINT "server_addresses_server_id_address_pk" PRIMARY KEY("server_id","address")
);
--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN IF NOT EXISTS "cluster_leave_pending_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "servers" ADD COLUMN IF NOT EXISTS "cluster_leader_retire_pending_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cluster_app_replicas_server_idx" ON "cluster_app_replicas" USING btree ("server_id");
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
