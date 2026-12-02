ALTER TABLE "apps" DROP CONSTRAINT IF EXISTS "apps_cluster_id_clusters_id_fk";
--> statement-breakpoint
ALTER TABLE "backup_runs" DROP CONSTRAINT IF EXISTS "backup_runs_left_on_server_id_servers_id_fk";
--> statement-breakpoint
ALTER TABLE "databases" DROP CONSTRAINT IF EXISTS "databases_cluster_id_clusters_id_fk";
--> statement-breakpoint
ALTER TABLE "domains" DROP CONSTRAINT IF EXISTS "domains_dns_zone_id_cluster_dns_zones_id_fk";
--> statement-breakpoint
DROP TABLE "cluster_app_replicas" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_binary_updates" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_checkout_copies" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_dns_zones" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_entrances" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_image_copies" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_join_requests" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_leader_keys" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_members" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_name_certs" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_name_servers" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_network_links" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_network_peers" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_teams" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_warnings" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_zone_certs" CASCADE;
--> statement-breakpoint
DROP TABLE "cluster_zone_states" CASCADE;
--> statement-breakpoint
DROP TABLE "clusters" CASCADE;
--> statement-breakpoint
DROP TABLE "failover_bundle_pushes" CASCADE;
--> statement-breakpoint
DROP TABLE "image_architectures" CASCADE;
--> statement-breakpoint
DROP TABLE "workload_placements" CASCADE;
--> statement-breakpoint
DROP TABLE "app_tunnel_domains" CASCADE;
--> statement-breakpoint
DROP TABLE "app_tunnels" CASCADE;
--> statement-breakpoint
ALTER TABLE "apps" DROP COLUMN "cluster_id";
--> statement-breakpoint
ALTER TABLE "apps" DROP COLUMN "answer_slot";
--> statement-breakpoint
ALTER TABLE "apps" DROP COLUMN "failover_from_backup";
--> statement-breakpoint
ALTER TABLE "backup_runs" DROP COLUMN "path";
--> statement-breakpoint
ALTER TABLE "backup_runs" DROP COLUMN "left_on_server_id";
--> statement-breakpoint
ALTER TABLE "backup_runs" DROP COLUMN "left_at";
--> statement-breakpoint
ALTER TABLE "backups" DROP COLUMN "base_backup";
--> statement-breakpoint
ALTER TABLE "databases" DROP COLUMN "cluster_id";
--> statement-breakpoint
ALTER TABLE "databases" DROP COLUMN "restore_bytes_per_sec";
--> statement-breakpoint
ALTER TABLE "databases" DROP COLUMN "wal_archived_at";
--> statement-breakpoint
ALTER TABLE "databases" DROP COLUMN "standby";
--> statement-breakpoint
ALTER TABLE "databases" DROP COLUMN "standby_from_cluster";
--> statement-breakpoint
ALTER TABLE "databases" DROP COLUMN "standby_seed";
--> statement-breakpoint
ALTER TABLE "pending_teardowns" DROP COLUMN "drop_set_aside";
--> statement-breakpoint
ALTER TABLE "domain_dns_records" DROP COLUMN "acme_record_id";
--> statement-breakpoint
ALTER TABLE "domains" DROP COLUMN "answers_everywhere";
--> statement-breakpoint
ALTER TABLE "domains" DROP COLUMN "dns_zone_id";
--> statement-breakpoint
ALTER TABLE "domains" DROP COLUMN "acme_cname_seen_at";
--> statement-breakpoint
ALTER TABLE "domains" DROP COLUMN "cert_challenge";
--> statement-breakpoint
ALTER TABLE "domains" DROP COLUMN "cluster_fallback";
--> statement-breakpoint
ALTER TABLE "instance_settings" DROP COLUMN "experiment_clusters";
--> statement-breakpoint
ALTER TABLE "servers" DROP COLUMN "cluster_leave_pending_at";
--> statement-breakpoint
ALTER TABLE "servers" DROP COLUMN "cluster_leader_retire_pending_at";
