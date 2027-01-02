import "server-only";

import { listServersForTeam, canHostWorkloads } from "../servers/roster";
import {
  requireActiveTeamId,
  requireCapability,
  requireExposePorts,
} from "../../membership";
import { connectAgent } from "../../infra/agent-client/connect";
import { mapCheckPortUnsupported } from "../../infra/agent-client/errors";
import { MAX_PORT } from "../../databases/ports";
import { hostPortClaimed } from "../servers/host-ports";
import { userError } from "../../i18n/user-error";
import { withoutRefused } from "../origin/userns";
import { assertQuotaServer, placeQuotaWorkload } from "../quotas/placement";
import { capsServerChoice } from "../team-lifecycle/ceiling";

const EXPOSE_PORT_MIN = 20000;
const EXPOSE_PORT_MAX = 40000;

export async function resolveTeamServer(teamId: string, serverId?: string) {
  const servers = (await listServersForTeam(teamId)).filter(canHostWorkloads);
  if (servers.length === 0) throw userError("databases.server.noneAvailable");
  let server;
  if (serverId) {
    server = servers.find((s) => s.id === serverId);
    if (!server) throw userError("databases.server.notFound");
    await assertQuotaServer(teamId, server);
  } else {
    // Only where the database could be provisioned, home or not.
    server = await placeQuotaWorkload(
      teamId,
      servers.filter((s) => s.agent?.certFingerprint),
    );
    // A capped member has no picker to answer with.
    if (!server) {
      const open = await withoutRefused(servers);
      if (open.length === 1 || (await capsServerChoice(teamId)))
        server = open.find((s) => s.agent?.certFingerprint) ?? open[0];
    }
    if (!server) throw userError("databases.server.pick");
  }
  if (!server.agent?.certFingerprint)
    throw userError("databases.server.notProvisioned", { server: server.name });
  return server;
}

/** A public database: with Origin the team's address on that server (any, before it is known), elsewhere the person's grant. */
export async function assertMayPublishDatabase(
  serverId: string | null,
  databaseId = "",
): Promise<void> {
  await requireExposePorts(
    serverId ? { serverId, id: databaseId } : undefined,
    "databases.port.needsDedicatedIp",
  );
}

async function isHostPortFree(
  serverId: string,
  port: number,
): Promise<boolean> {
  const conn = await connectAgent(serverId);
  try {
    const res = await conn.checkPort(port);
    return res.available;
  } catch (e) {
    throw mapCheckPortUnsupported(e);
  } finally {
    conn.close();
  }
}

async function portClaimedByAnotherDatabase(
  serverId: string,
  port: number,
  exceptId?: string,
): Promise<boolean> {
  return hostPortClaimed(serverId, port, { databaseId: exceptId });
}

export async function assertHostPortAvailable(
  server: { id: string; name: string },
  port: number,
  exceptId?: string,
): Promise<void> {
  if (
    (await portClaimedByAnotherDatabase(server.id, port, exceptId)) ||
    !(await isHostPortFree(server.id, port))
  )
    throw userError("databases.port.taken", {
      port: String(port),
      server: server.name,
    });
}

export async function hostPortsInUse(
  serverId: string,
  ports: number[],
): Promise<{ checked: boolean; inUse: number[]; reason: string | null }> {
  const teamId = await requireActiveTeamId();
  await assertMayPublishDatabase(null);
  const server = await resolveTeamServer(teamId, serverId);
  await assertMayPublishDatabase(server.id);

  const wanted = [...new Set(ports)]
    .filter((p) => Number.isInteger(p) && p >= 1 && p <= MAX_PORT)
    .slice(0, 50);
  const inUse: number[] = [];
  for (const port of wanted) {
    if (await portClaimedByAnotherDatabase(server.id, port)) {
      inUse.push(port);
      continue;
    }
    try {
      if (!(await isHostPortFree(server.id, port))) inUse.push(port);
    } catch (e) {
      return {
        checked: false,
        inUse: [],
        reason:
          e instanceof Error
            ? e.message
            : userError("databases.port.notChecked").message,
      };
    }
  }
  return { checked: true, inUse, reason: null };
}

export async function generateAvailableDbPort(input: {
  serverId?: string;
}): Promise<number> {
  const { teamId } = await requireCapability("create_databases");
  await assertMayPublishDatabase(null);
  const server = await resolveTeamServer(teamId, input.serverId);
  await assertMayPublishDatabase(server.id);

  const span = EXPOSE_PORT_MAX - EXPOSE_PORT_MIN + 1;
  const start = Math.floor(Math.random() * span);
  const MAX_TRIES = 40;
  for (let i = 0; i < MAX_TRIES; i++) {
    const candidate = EXPOSE_PORT_MIN + ((start + i * 733) % span);
    if (await isHostPortFree(server.id, candidate)) return candidate;
  }
  throw userError("databases.port.noneFree");
}
