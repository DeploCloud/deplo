import { builder } from "../builder";
import type { CleanupRunDTO } from "@/lib/data/docker-cleanup/run-history";
import { runCleanupNow } from "@/lib/data/docker-cleanup/sweep";

const DockerCleanupTriggerEnum = builder.enumType("DockerCleanupTrigger", {
  values: ["manual", "scheduled"] as const,
});

const DockerCleanupRunStatusEnum = builder.enumType("DockerCleanupRunStatus", {
  values: ["running", "success", "failed"] as const,
});

const DockerCleanupRunRef = builder
  .objectRef<CleanupRunDTO>("DockerCleanupRun")
  .implement({
    description:
      "One sweep on one server. Its outcome lands in Activity: what was reclaimed, or why it failed.",
    fields: (t) => ({
      id: t.exposeID("id"),
      serverId: t.exposeID("serverId", { nullable: true }),
      serverName: t.exposeString("serverName"),
      trigger: t.field({
        type: DockerCleanupTriggerEnum,
        resolve: (r) => r.trigger,
      }),
      actor: t.exposeString("actor"),
      status: t.field({
        type: DockerCleanupRunStatusEnum,
        resolve: (r) => r.status,
      }),
      error: t.exposeString("error", { nullable: true }),
      reclaimedBytes: t.exposeFloat("reclaimedBytes"),
      startedAt: t.exposeString("startedAt"),
      finishedAt: t.exposeString("finishedAt", { nullable: true }),
    }),
  });

builder.mutationFields((t) => ({
  runDockerCleanupNow: t.field({
    type: DockerCleanupRunRef,
    authScopes: { instanceAdmin: true },
    description:
      "START a full sweep of this server now, the same one Deplo runs every night and whenever its disk passes 85%. Returns IMMEDIATELY with the `running` run; the outcome lands in Activity. Errors only when the server is unknown or a sweep is already running there. It never removes a container, a named volume, or anything a container still uses.",
    args: { serverId: t.arg.string({ required: true }) },
    resolve: (_r, { serverId }) => runCleanupNow(serverId),
  }),
}));
