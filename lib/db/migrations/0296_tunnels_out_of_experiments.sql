-- Tunnels leave Experiments: a rollback to a release that still reads the switch finds it on.
ALTER TABLE "instance_settings" ALTER COLUMN "experiment_tunnels" SET DEFAULT true;--> statement-breakpoint
UPDATE "instance_settings" SET "experiment_tunnels" = true;
