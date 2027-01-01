import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { actorName } from "../../auth/current-user";
import { newId, nowIso } from "../../ids";
import { requireInstanceAdmin } from "../../membership";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { recordActivity } from "../activity";
import { followServerRecords } from "../dns-providers/follow";
import { assertHostingProfile } from "../hosting/profile";
import { withKeyedLock } from "../keyed-mutex";
import { getServerById } from "../servers/roster";
import { heldOn, poolLock } from "./binding";
import { bindOn, cleanPoolAddress } from "./pool";
import { mayGive } from "./subnet-rules";
import { othersOn } from "./users";
import { portsStillOn } from "./left-stacks";
import { moveNetworks, unbind } from "./address-networks";
import { moveTeamNames, rerouteMoved } from "./team-names";

interface AssignAddressInput {
  serverId: string;
  address: string;
  teamId: string;
  /** Only this App publishes on it and leaves from it. */
  appId?: string | null;
}

export async function assignAddress(
  input: AssignAddressInput,
): Promise<string> {
  await requireInstanceAdmin();
  await assertHostingProfile();
  return assignAddressAs(input, { actor: await actorName() });
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function assignAddressAs(
  input: AssignAddressInput,
  opts: {
    actor: string;
    billingClientRef?: string | null;
    /** Called once every next deploy uses the address: only the reroutes of what runs are left. */
    onSaved?: (id: string) => void;
  },
): Promise<string> {
  const address = cleanPoolAddress(input.address);
  const server = await getServerById(input.serverId);
  if (!server) throw userError("apps.server.notFound");
  return withKeyedLock(poolLock(server.id), async () => {
    const db = getDb();
    const assertDedicated = async () => {
      if (!(await mayGive(server.id, address, input.teamId)))
        throw userError("servers.ipPool.notDedicated", { address });
    };
    await assertDedicated();
    if ((await heldOn(server.id)).some((h) => h.address === address))
      throw userError("servers.ipPool.taken", { address });
    // The server last: what is still coming up is held by the first check, and is up by the second.
    const left = await portsStillOn(server.id, address);
    left.push(
      ...(await othersOn(server.id, address, {
        teamId: input.teamId,
        appId: input.appId ?? null,
      })),
    );
    if (left.length > 0)
      throw userError("servers.ipPool.portsLeftOn", {
        address,
        names: [...new Set(left)].join(", "),
      });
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
    try {
      const given = await db
        .insert(ipAssignments)
        .values({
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
        })
        .onConflictDoNothing()
        .returning({ id: ipAssignments.id });
      if (!given.length) throw userError("servers.ipPool.taken", { address });
      // The pool may change while the server answers; a held address no longer can.
      await assertDedicated();
      await moveNetworks(server.id, input.teamId, address);
      await markPending(server.id, input.teamId, input.appId ?? null);
    } catch (e) {
      // The bind outlives a reboot: without its row nobody would ever release it.
      await db.delete(ipAssignments).where(eq(ipAssignments.id, id));
      await moveNetworks(server.id, input.teamId, address)
        .then(async () => {
          // Another panel process gave it meanwhile: it is that team's now.
          if (!(await heldOn(server.id)).some((h) => h.address === address))
            await unbind(server.id, address);
        })
        .catch((undo) =>
          console.warn(
            `[deplo] undoing the assign of ${address} failed:`,
            undo,
          ),
        );
      throw e;
    }
    await recordActivity(
      "instance",
      activityText("teams.ipAssigned", { address }),
      opts.actor,
      input.appId ?? null,
      input.teamId,
    );
    const moved = await moveTeamNames(
      server.id,
      input.teamId,
      address,
      opts.actor,
    );
    opts.onSaved?.(id);
    await rerouteMoved(moved);
    await followServerRecords(server.id, { teamId: input.teamId });
    return id;
  });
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
