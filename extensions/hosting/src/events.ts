import type { EventName, EventPayload } from "@deplocloud/sdk/manifest";
import { wake } from "./engine";
import { all, readKv, writeKv } from "./shared/store";
import { warnFull } from "./warnings";

type Handler = (event: EventPayload) => Promise<void>;

const hurry: Handler = async ({ appId }) => {
  if (appId) await wake(appId);
};

const warnTeam: Handler = async ({ teamId }) => {
  if (!teamId) return;
  // A team with more Apps than a run has calls: the rest is warned by the reconciliation.
  for (const s of await all("services", { team_id: teamId })) await warnFull(s);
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
  "team.usage_high": warnTeam,
  "server.offline": server(false),
  "server.online": server(true),
} satisfies Partial<Record<EventName, Handler>>;
