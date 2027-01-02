import "server-only";

import { eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { serverAgentCapabilities } from "../../db/schema/control-plane/servers";
import { isDeploHostServer } from "../../deploy/domains";
import { userError } from "../../i18n/user-error";
import {
  HOST_AUDIT_CAPABILITY,
  USERNS_REMAP_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { isInstanceAdmin } from "../../membership";
import type { Server } from "../../types/server";
import { getServerById } from "../servers/roster";
import { isOriginProfile } from "./profile";

// DEP-287: a server with Origin keeps each container's users apart from the host's, unless staff accepted it.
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

/** Why a server is refused. An agent that reports the host check would report separate user ids too. */
export type ServerRefusal = "sharedUserIds" | "agentTooOld";

function refusalOf(
  server: Judged,
  capabilities: readonly string[],
): ServerRefusal | null {
  if (!sharedUserIdsRefused(server, capabilities)) return null;
  return capabilities.includes(HOST_AUDIT_CAPABILITY)
    ? "sharedUserIds"
    : "agentTooOld";
}

/** Staff read the reason and what to do; anyone else only that the server is not for use. */
export async function refusalError(
  server: { name: string },
  why: ServerRefusal,
) {
  const key = (await isInstanceAdmin()) ? why : "unavailable";
  return userError(`servers.origin.${key}`, { server: server.name });
}

export async function assertUsersApart(
  serverId: string,
  capabilities: readonly string[],
): Promise<void> {
  if (capabilities.includes(USERNS_REMAP_CAPABILITY)) return;
  if (!(await isOriginProfile())) return;
  const server = await getServerById(serverId);
  const why = server && refusalOf(server, capabilities);
  if (why) throw await refusalError(server, why);
}

/** On a Deplo with Origin: whether the server's last Hello lacked separate user ids. Null when unknown or without Origin. */
export async function serverSharesUserIds(
  serverId: string,
): Promise<boolean | null> {
  if (!(await isOriginProfile())) return null;
  const caps = await getDb()
    .select({ capability: serverAgentCapabilities.capability })
    .from(serverAgentCapabilities)
    .where(eq(serverAgentCapabilities.serverId, serverId));
  if (caps.length === 0) return null;
  return !caps.some((c) => c.capability === USERNS_REMAP_CAPABILITY);
}

/** On a Deplo with Origin: the servers its gate refuses now, each with its reason. */
export async function serversRefusedForSharedUserIds(
  servers: Server[],
): Promise<Map<string, ServerRefusal>> {
  if (!servers.length || !(await isOriginProfile())) return new Map();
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
  return new Map(
    servers.flatMap((s) => {
      const said = caps.get(s.id);
      const why = said && refusalOf(s, said);
      return why ? [[s.id, why] as const] : [];
    }),
  );
}

/** The servers Deplo may use: a refused one counts as not there. */
export async function withoutRefused(servers: Server[]): Promise<Server[]> {
  const refused = await serversRefusedForSharedUserIds(servers);
  return servers.filter((s) => !refused.has(s.id));
}

/** Placement: the servers the gate refuses, by id, so a pick names that reason and not their missing specs. */
export async function refusedServerIds(
  ids: string[],
): Promise<Map<string, ServerRefusal>> {
  if (!ids.length || !(await isOriginProfile())) return new Map();
  const servers = await Promise.all(ids.map((id) => getServerById(id)));
  return serversRefusedForSharedUserIds(
    servers.filter((s): s is Server => s !== null),
  );
}

/** A server picked by hand, to run or to build on, is one Deplo may use. */
export async function assertNotRefused(server: {
  id: string;
  name: string;
}): Promise<void> {
  const why = (await refusedServerIds([server.id])).get(server.id);
  if (why) throw await refusalError(server, why);
}
