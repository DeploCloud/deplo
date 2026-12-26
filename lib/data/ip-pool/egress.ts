import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import {
  environments as environmentsTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import type { AgentConnection } from "../../infra/agent-client/connection";
import {
  NETWORK_EGRESS_CAPABILITY,
  SMTP_BLOCK_CAPABILITY,
} from "../../infra/agent-client/hello-capabilities";
import { appNetwork } from "../../deploy/network";
import { userError } from "../../i18n/user-error";
import { connectAgent } from "../../infra/agent-client/connect";
import { isHostingProfile } from "../hosting/profile";
import { sendTeamSmtp } from "../hosting/smtp";
import {
  heldOn,
  pickEgress,
  teamNetworksOn,
  type Egress,
  type HeldAddress,
} from "./binding";

/** Every network of the team leaves from the team's first address; an App's own address wins on its network, the first given of several. */
export async function teamEgressPlan(
  serverId: string,
  teamId: string,
  held: HeldAddress[],
  alsoOn: string[] = [],
): Promise<Map<string, Egress>> {
  const mine = held.filter((h) => h.teamId === teamId);
  const base = pickEgress(
    mine.filter((h) => h.appId == null).map((h) => h.address),
  );
  const plan = new Map<string, Egress>();
  for (const n of [...(await teamNetworksOn(teamId, serverId)), ...alsoOn])
    plan.set(n, base);
  const own = mine.filter((h) => h.appId != null);
  if (own.length === 0) return plan;
  const rows = await getDb()
    .select({ id: appsTable.id, environmentId: appsTable.environmentId })
    .from(appsTable)
    .where(
      and(
        eq(appsTable.teamId, teamId),
        inArray(
          appsTable.id,
          own.map((h) => h.appId!),
        ),
      ),
    );
  const networks = new Map(
    rows.map((app) => [app.id, appNetwork({ ...app, teamId })]),
  );
  // Apps on one network share its way out: the first address given stays it.
  for (const network of new Set(networks.values()))
    plan.set(
      network,
      pickEgress(
        own
          .filter((h) => networks.get(h.appId!) === network)
          .map((h) => h.address),
      ),
    );
  return plan;
}

/** The networks of the team's top level and of each of its Environments, whatever runs there. */
export async function homeNetworks(teamId: string): Promise<string[]> {
  const rows = await getDb()
    .select({ id: environmentsTable.id })
    .from(environmentsTable)
    .innerJoin(projectsTable, eq(projectsTable.id, environmentsTable.projectId))
    .where(eq(projectsTable.teamId, teamId));
  return [null, ...rows.map((r) => r.id)].map((environmentId) =>
    appNetwork({ teamId, environmentId }),
  );
}

async function teamOfNetwork(network: string): Promise<string | null> {
  const db = getDb();
  const [, kind, id] = /^deplo-(team|env|preview)-(.+)$/.exec(network) ?? [];
  if (!id) return null;
  if (kind === "team") return id;
  const [row] =
    kind === "env"
      ? await db
          .select({ teamId: projectsTable.teamId })
          .from(environmentsTable)
          .innerJoin(
            projectsTable,
            eq(projectsTable.id, environmentsTable.projectId),
          )
          .where(eq(environmentsTable.id, id))
      : await db
          .select({ teamId: appsTable.teamId })
          .from(appPreviewsTable)
          .innerJoin(appsTable, eq(appsTable.id, appPreviewsTable.appId))
          .where(eq(appPreviewsTable.deployKey, id));
  return row?.teamId ?? null;
}

/** Where each of these networks leaves from now, whoever it belongs to; one of a deleted Environment leaves from the server's own address. */
export async function egressOfNetworks(
  serverId: string,
  networks: string[],
  held: HeldAddress[],
): Promise<Map<string, Egress>> {
  const plan = new Map<string, Egress>();
  for (const n of networks) {
    const teamId = await teamOfNetwork(n);
    const own = teamId && (await teamEgressPlan(serverId, teamId, held, [n]));
    plan.set(n, (own && own.get(n)) || { ipv4: "", ipv6: "" });
  }
  return plan;
}

/** Applies the plan on the server; a network that is not there yet takes it at its next deploy. */
export async function applyEgressPlan(
  conn: AgentConnection,
  plan: Map<string, Egress>,
): Promise<void> {
  for (const [network, egress] of plan)
    await conn.setNetworkEgress({ network, ...egress });
}

/** Before a deploy: a network with its own address leaves from it, and the team keeps its port 25. */
export async function prepareDeployNetwork(
  capabilities: readonly string[],
  opts: { serverId: string; appId: string; network: string },
): Promise<void> {
  const [app] = await getDb()
    .select({ teamId: appsTable.teamId })
    .from(appsTable)
    .where(eq(appsTable.id, opts.appId));
  if (!app) return;
  const egress = await ownEgress(opts.serverId, app.teamId, opts.network);
  if (egress && !capabilities.includes(NETWORK_EGRESS_CAPABILITY))
    throw userError("servers.ipPool.dockerTooOld");
  // Closed is sent too: a server that missed the closing takes it here.
  const smtp =
    capabilities.includes(SMTP_BLOCK_CAPABILITY) && (await isHostingProfile());
  if (!egress && !smtp) return;
  const conn = await connectAgent(opts.serverId);
  try {
    if (egress)
      await conn.setNetworkEgress({ network: opts.network, ...egress });
    if (smtp)
      await sendTeamSmtp(conn, app.teamId, opts.serverId, [opts.network]);
  } finally {
    conn.close();
  }
}

/** The address the network leaves from, null when it leaves from the server's. */
async function ownEgress(
  serverId: string,
  teamId: string,
  network: string,
): Promise<Egress | null> {
  const held = (await heldOn(serverId)).filter((h) => h.teamId === teamId);
  if (held.length === 0) return null;
  const egress = (await teamEgressPlan(serverId, teamId, held)).get(network);
  return egress?.ipv4 || egress?.ipv6 ? egress : null;
}
