import type { EventName, EventPayload } from "@deplocloud/sdk/manifest";
import { wake } from "./engine";
import { attempt } from "./shared/host";
import { queueCallback } from "./shared/outbox";
import { all, readKv, writeKv } from "./shared/store";
import type { ServiceRow } from "./shared/types";

type Handler = (event: EventPayload) => Promise<void>;

const MIB = 1024 ** 2;
const WARN_AT = 0.8;

const hurry: Handler = async ({ appId }) => {
  if (appId) await wake(appId);
};

/** Bytes used by this service alone; null is not measured, or nobody can say whose they are. */
async function measured(s: ServiceRow, teamId: string) {
  const managed = s.mode === "managed";
  if (!managed && !s.app_id) return null;
  const { value } = await attempt("usage.read", {
    teamId,
    ...(managed ? {} : { appId: s.app_id! }),
  });
  if (!value) return null;
  return {
    disk: (managed ? value.usage : value.app)?.diskBytes ?? null,
    // shortcut: backups are measured by team, split them when usage.read has them by App
    backup: managed || value.appCount === 1 ? value.backupBytes : null,
  };
}

const warnFull: Handler = async ({ teamId, at }) => {
  if (!teamId) return;
  // shortcut: one read per service, page them when a customer can have over 90 single apps
  for (const s of await all("services", { team_id: teamId })) {
    if (s.state !== "active" && s.state !== "suspended") continue;
    const used = await measured(s, teamId);
    if (!used) continue;
    for (const resource of ["disk", "backup"] as const) {
      const bytes = used[resource];
      const sold_mb = (s[`${resource}_gb`] ?? 0) * 1024;
      if (!sold_mb || bytes === null || bytes < WARN_AT * sold_mb * MIB)
        continue;
      // The cause is the month: Deplo tells each time the team goes over, the billing hears it once.
      await queueCallback(
        s,
        "service.usage_warning",
        `${resource} ${at.slice(0, 7)}`,
        { warning: { resource, used_mb: Math.floor(bytes / MIB), sold_mb } },
      );
    }
  }
};

const server =
  (online: boolean): Handler =>
  async ({ serverId }) => {
    if (!serverId) return;
    const off = (await readKv("servers.offline")) ?? [];
    if (off.includes(serverId) !== online) return;
    await writeKv(
      "servers.offline",
      online ? off.filter((id) => id !== serverId) : [...off, serverId],
    );
  };

export const events = {
  "deployment.succeeded": hurry,
  "deployment.failed": hurry,
  "database.ready": hurry,
  "team.usage_high": warnFull,
  "server.offline": server(false),
  "server.online": server(true),
} satisfies Partial<Record<EventName, Handler>>;
