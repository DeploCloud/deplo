import "server-only";

import { eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { serverAgentCapabilities } from "../../db/schema/control-plane/servers";
import { isDeploHostServer } from "../../deploy/domains";
import { userError } from "../../i18n/user-error";
import { USERNS_REMAP_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import type { Server } from "../../types/server";
import { getServerById } from "../servers/roster";
import { isHostingProfile } from "./profile";

// DEP-287: a hosting server keeps each container's users apart from the host's, unless staff accepted it.
type Judged = Pick<
  Server,
  "storageOnly" | "importOnly" | "acceptSharedUserIds" | "deploHost"
>;

/** The Deplo host passed its installer's own check (or its --no-userns-remap); a storage server runs nothing. */
export function sharedUserIdsRefused(
  server: Judged,
  capabilities: readonly string[],
): boolean {
  if (capabilities.includes(USERNS_REMAP_CAPABILITY)) return false;
  return !(
    isDeploHostServer(server) ||
    server.storageOnly ||
    server.importOnly ||
    server.acceptSharedUserIds
  );
}

export async function assertUsersApart(
  serverId: string,
  capabilities: readonly string[],
): Promise<void> {
  if (capabilities.includes(USERNS_REMAP_CAPABILITY)) return;
  if (!(await isHostingProfile())) return;
  const server = await getServerById(serverId);
  if (server && sharedUserIdsRefused(server, capabilities))
    throw userError("servers.hosting.sharedUserIds", { server: server.name });
}

/** On a hosting Deplo: whether the server's last Hello lacked separate user ids. Null when unknown or not hosting. */
export async function serverSharesUserIds(
  serverId: string,
): Promise<boolean | null> {
  if (!(await isHostingProfile())) return null;
  const caps = await getDb()
    .select({ capability: serverAgentCapabilities.capability })
    .from(serverAgentCapabilities)
    .where(eq(serverAgentCapabilities.serverId, serverId));
  if (caps.length === 0) return null;
  return !caps.some((c) => c.capability === USERNS_REMAP_CAPABILITY);
}

/** On a hosting Deplo: the servers its gate refuses now, for the Servers pages' warning. */
export async function serversRefusedForSharedUserIds(
  servers: Server[],
): Promise<Set<string>> {
  if (!servers.length || !(await isHostingProfile())) return new Set();
  const rows = await getDb()
    .select({
      serverId: serverAgentCapabilities.serverId,
      capability: serverAgentCapabilities.capability,
    })
    .from(serverAgentCapabilities)
    .where(
      inArray(
        serverAgentCapabilities.serverId,
        servers.map((s) => s.id),
      ),
    );
  const caps = new Map<string, string[]>();
  for (const r of rows)
    caps.set(r.serverId, [...(caps.get(r.serverId) ?? []), r.capability]);
  return new Set(
    servers
      .filter((s) => caps.has(s.id) && sharedUserIdsRefused(s, caps.get(s.id)!))
      .map((s) => s.id),
  );
}

/** Placement: the servers the gate refuses, by id, so a pick names that reason and not their missing specs. */
export async function refusedServerIds(ids: string[]): Promise<Set<string>> {
  if (!ids.length || !(await isHostingProfile())) return new Set();
  const servers = await Promise.all(ids.map((id) => getServerById(id)));
  return serversRefusedForSharedUserIds(
    servers.filter((s): s is Server => s !== null),
  );
}
