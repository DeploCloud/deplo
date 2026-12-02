DROP TABLE "docker_cleanup_excluded_servers" CASCADE;--> statement-breakpoint
DROP TABLE "docker_cleanup_policy" CASCADE;--> statement-breakpoint
DROP TABLE "docker_cleanup_policy_scopes" CASCADE;--> statement-breakpoint
DROP TABLE "docker_cleanup_run_items" CASCADE;--> statement-breakpoint
DROP TABLE "installed_plugins" CASCADE;--> statement-breakpoint
ALTER TABLE "apps" DROP COLUMN IF EXISTS "cluster_id";
--> statement-breakpoint
ALTER TABLE "apps" DROP COLUMN IF EXISTS "answer_slot";
--> statement-breakpoint
ALTER TABLE "apps" DROP COLUMN IF EXISTS "failover_from_backup";
--> statement-breakpoint
ALTER TABLE "backup_runs" DROP COLUMN IF EXISTS "path";
--> statement-breakpoint
ALTER TABLE "backup_runs" DROP COLUMN IF EXISTS "left_on_server_id";
--> statement-breakpoint
ALTER TABLE "backup_runs" DROP COLUMN IF EXISTS "left_at";
--> statement-breakpoint
ALTER TABLE "backups" DROP COLUMN IF EXISTS "base_backup";
--> statement-breakpoint
ALTER TABLE "databases" DROP COLUMN IF EXISTS "cluster_id";
--> statement-breakpoint
ALTER TABLE "databases" DROP COLUMN IF EXISTS "restore_bytes_per_sec";
--> statement-breakpoint
ALTER TABLE "databases" DROP COLUMN IF EXISTS "wal_archived_at";
--> statement-breakpoint
ALTER TABLE "databases" DROP COLUMN IF EXISTS "standby";
--> statement-breakpoint
ALTER TABLE "databases" DROP COLUMN IF EXISTS "standby_from_cluster";
--> statement-breakpoint
ALTER TABLE "databases" DROP COLUMN IF EXISTS "standby_seed";
--> statement-breakpoint
ALTER TABLE "pending_teardowns" DROP COLUMN IF EXISTS "drop_set_aside";
--> statement-breakpoint
ALTER TABLE "domain_dns_records" DROP COLUMN IF EXISTS "acme_record_id";
--> statement-breakpoint
ALTER TABLE "domains" DROP COLUMN IF EXISTS "answers_everywhere";
--> statement-breakpoint
ALTER TABLE "domains" DROP COLUMN IF EXISTS "dns_zone_id";
--> statement-breakpoint
ALTER TABLE "domains" DROP COLUMN IF EXISTS "acme_cname_seen_at";
--> statement-breakpoint
ALTER TABLE "domains" DROP COLUMN IF EXISTS "cert_challenge";
--> statement-breakpoint
ALTER TABLE "domains" DROP COLUMN IF EXISTS "cluster_fallback";
--> statement-breakpoint
ALTER TABLE "instance_settings" DROP COLUMN IF EXISTS "experiment_clusters";
--> statement-breakpoint
ALTER TABLE "servers" DROP COLUMN IF EXISTS "cluster_leave_pending_at";
--> statement-breakpoint
ALTER TABLE "servers" DROP COLUMN IF EXISTS "cluster_leader_retire_pending_at";
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_app_replicas" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_binary_updates" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_dns_zones" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_entrances" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_image_copies" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_join_requests" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_leader_keys" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_members" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_name_certs" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_name_servers" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_network_links" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_network_peers" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_teams" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_warnings" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_zone_certs" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "cluster_zone_states" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "clusters" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "failover_bundle_pushes" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "image_architectures" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "workload_placements" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "app_tunnel_domains" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "app_tunnels" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "server_addresses" CASCADE;
