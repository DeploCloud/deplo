import { dockerCleanupRuns } from "../db/schema/control-plane/docker-cleanup";
import type { TestDb } from "../db/test-harness";
import type { CleanupRunStatus, CleanupTrigger } from "./docker-cleanup/scopes";
import { SERVER_1 } from "./app-graph-test-helpers";

const T0 = "2026-01-01T00:00:00.000Z";

export const TRUNCATE_CLEANUP = `truncate table
  docker_cleanup_run_items, docker_cleanup_runs,
  docker_cleanup_policy_scopes, docker_cleanup_excluded_servers, docker_cleanup_policy
  restart identity cascade;`;

export interface SeedCleanupRunOpts {
  id: string;
  serverId?: string | null;
  serverName?: string;
  trigger?: CleanupTrigger;
  actor?: string;
  status?: CleanupRunStatus;
  error?: string | null;
  reclaimedBytes?: number;
  startedAt?: string;
  finishedAt?: string | null;
}

export async function seedCleanupRun(
  db: TestDb,
  opts: SeedCleanupRunOpts,
): Promise<string> {
  const status = opts.status ?? "success";
  const serverId = opts.serverId === undefined ? SERVER_1 : opts.serverId;
  await db.insert(dockerCleanupRuns).values({
    id: opts.id,
    serverId,
    serverName: opts.serverName ?? serverId ?? "removed-server",
    trigger: opts.trigger ?? "manual",
    actor: opts.actor ?? "Tester",
    status,
    error: opts.error ?? null,
    reclaimedBytes: opts.reclaimedBytes ?? 0,
    startedAt: opts.startedAt ?? T0,
    finishedAt:
      opts.finishedAt === undefined
        ? status === "running"
          ? null
          : (opts.startedAt ?? T0)
        : opts.finishedAt,
  });
  return opts.id;
}
