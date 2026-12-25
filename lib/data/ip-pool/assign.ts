import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import {
  ipAssignments,
  serverIpAddresses,
} from "../../db/schema/control-plane/network";
import { actorName } from "../../auth/current-user";
import { newId, nowIso } from "../../ids";
import { requireInstanceAdmin } from "../../membership";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { connectAgent } from "../../infra/agent-client/connect";
import { NETWORK_EGRESS_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { recordActivity } from "../activity";
import { withKeyedLock } from "../keyed-mutex";
import { getServerById } from "../servers/roster";
import { heldOn } from "./binding";
import { applyEgressPlan, teamEgressPlan } from "./egress";
import { bindOn, cleanPoolAddress } from "./pool";

// DEP-282: assign binds, then moves the team's networks onto it; release moves them off, then unbinds.
export interface AssignAddressInput {
  serverId: string;
  address: string;
  teamId: string;
  /** Only this App publishes on it and leaves from it. */
  appId?: string | null;
}

const poolLock = (serverId: string) => `ip-pool:${serverId}`;

export async function assignAddress(
  input: AssignAddressInput,
): Promise<string> {
  await requireInstanceAdmin();
  return assignAddressAs(input, { actor: await actorName() });
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function assignAddressAs(
  input: AssignAddressInput,
  opts: { actor: string; billingClientRef?: string | null },
): Promise<string> {
  const address = cleanPoolAddress(input.address);
  const server = await getServerById(input.serverId);
  if (!server) throw userError("apps.server.notFound");
  return withKeyedLock(poolLock(server.id), async () => {
    const db = getDb();
    const [pool] = await db
      .select({ kind: serverIpAddresses.kind })
      .from(serverIpAddresses)
      .where(
        and(
          eq(serverIpAddresses.serverId, server.id),
          eq(serverIpAddresses.address, address),
        ),
      );
    if (pool?.kind !== "dedicated")
      throw userError("servers.ipPool.notDedicated", { address });
    if ((await heldOn(server.id)).some((h) => h.address === address))
      throw userError("servers.ipPool.taken", { address });
    const [team] = await db
      .select({ name: teamsTable.name })
      .from(teamsTable)
      .where(eq(teamsTable.id, input.teamId));
    if (!team) throw userError("teams.notFound");
    let appName: string | null = null;
    if (input.appId) {
      const [app] = await db
        .select({ name: appsTable.name })
        .from(appsTable)
        .where(
          and(
            eq(appsTable.id, input.appId),
            eq(appsTable.teamId, input.teamId),
            eq(appsTable.serverId, server.id),
          ),
        );
      if (!app) throw userError("servers.ipPool.appElsewhere");
      appName = app.name;
    }
    await bindOn(server.id, server.name, address);
    const id = newId("ipa");
    await db.insert(ipAssignments).values({
      id,
      serverId: server.id,
      address,
      teamId: input.teamId,
      teamName: team.name,
      appId: input.appId ?? null,
      appName,
      billingClientRef: opts.billingClientRef ?? null,
      assignedBy: opts.actor,
      assignedAt: nowIso(),
    });
    try {
      await moveNetworks(server.id, input.teamId);
    } catch (e) {
      await db.delete(ipAssignments).where(eq(ipAssignments.id, id));
      throw e;
    }
    await markPending(server.id, input.teamId, input.appId ?? null);
    await recordActivity(
      "instance",
      activityText("teams.ipAssigned", { address }),
      opts.actor,
      input.appId ?? null,
      input.teamId,
    );
    return id;
  });
}

export async function releaseAddress(assignmentId: string): Promise<void> {
  await requireInstanceAdmin();
  await releaseAddressAs(assignmentId, { actor: await actorName() });
}

export async function releaseAddressAs(
  assignmentId: string,
  opts: { actor: string },
): Promise<void> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(ipAssignments)
    .where(
      and(eq(ipAssignments.id, assignmentId), isNull(ipAssignments.releasedAt)),
    );
  if (!row) throw userError("servers.ipPool.notAssigned");
  await withKeyedLock(poolLock(row.serverId), async () => {
    const at = nowIso();
    await db
      .update(ipAssignments)
      .set({ releasedAt: at, releasedBy: opts.actor })
      .where(eq(ipAssignments.id, row.id));
    try {
      await moveNetworks(row.serverId, row.teamId);
      const conn = await connectAgent(row.serverId);
      try {
        await conn.unbindAddress({ address: row.address });
      } finally {
        conn.close();
      }
    } catch (e) {
      // Still on the server: the team keeps it until a release goes through.
      await db
        .update(ipAssignments)
        .set({ releasedAt: null, releasedBy: null })
        .where(eq(ipAssignments.id, row.id));
      throw e;
    }
    await markPending(row.serverId, row.teamId, row.appId);
    await recordActivity(
      "instance",
      activityText("teams.ipReleased", { address: row.address }),
      opts.actor,
      row.appId,
      row.teamId,
    );
  });
}

async function moveNetworks(serverId: string, teamId: string): Promise<void> {
  const plan = await teamEgressPlan(serverId, teamId, await heldOn(serverId));
  if (plan.size === 0) return;
  const conn = await connectAgent(serverId);
  try {
    const { capabilities } = await conn.hello();
    if (!capabilities.includes(NETWORK_EGRESS_CAPABILITY))
      throw userError("servers.ipPool.agentTooOld");
    await applyEgressPlan(conn, plan);
  } finally {
    conn.close();
  }
}

// Published ports move to the new address at the next deploy, as any other change that needs one.
async function markPending(
  serverId: string,
  teamId: string,
  appId: string | null,
): Promise<void> {
  await getDb()
    .update(appsTable)
    .set({ pendingChangesAt: nowIso() })
    .where(
      and(
        eq(appsTable.serverId, serverId),
        eq(appsTable.teamId, teamId),
        appId ? eq(appsTable.id, appId) : undefined,
      ),
    );
}
