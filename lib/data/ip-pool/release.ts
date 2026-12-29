import "server-only";

import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "../../db/client";
import {
  ipAssignments,
  ipPortsLeft,
  type PortsKind,
} from "../../db/schema/control-plane/network";
import { actorName } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { requireInstanceAdmin } from "../../membership";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { rehostPublicDatabases } from "../databases/stack";
import { followServerRecords } from "../dns-providers/follow";
import { withKeyedLock } from "../keyed-mutex";
import { teamBounds } from "../team-lifecycle/bounds";
import { heldOn, poolLock } from "./binding";
import {
  busyDatabases,
  deletedStillOn,
  mayHavePorts,
  type Released,
} from "./ports-on-address";
import { moveNetworks, unbind } from "./address-networks";
import { reapplyPorts, reapplyWhenFree, recordRelease } from "./reapply-ports";
import { moveTeamNames, rerouteMoved } from "./team-names";

export async function releaseAddress(assignmentId: string): Promise<void> {
  await requireInstanceAdmin();
  await releaseAddressAs(assignmentId, { actor: await actorName() });
}

export async function releaseAddressAs(
  assignmentId: string,
  opts: {
    actor: string;
    /** Called once the address is off the server: only the workloads that used it are left to re-apply. */
    onSaved?: () => void;
  },
): Promise<void> {
  const db = getDb();
  const current = () =>
    db
      .select()
      .from(ipAssignments)
      .where(
        and(
          eq(ipAssignments.id, assignmentId),
          isNull(ipAssignments.releasedAt),
        ),
      );
  const [found] = await current();
  if (!found) throw userError("servers.ipPool.notAssigned");
  await withKeyedLock(poolLock(found.serverId), async () => {
    const [row] = await current();
    if (!row) throw userError("servers.ipPool.notAssigned");
    // Asks the server for each removal, so it goes first: the list below is read right before the marks.
    const deleted = await deletedStillOn(row);
    const workloads = await mayHavePorts(row);
    const at = nowIso();
    const marks = [
      ...workloads.apps.map((a) => ({ kind: "app" as const, id: a.id })),
      ...workloads.dbs.map((d) => ({ kind: "database" as const, id: d.id })),
      ...deleted.map((id) => ({ kind: "app" as const, id })),
    ].map(({ kind, id }) => ({ assignmentId: row.id, kind, workloadId: id }));
    let added: { kind: PortsKind; id: string }[] = [];
    // Marked before anything is tried: whatever stops Deplo from here on, the address stays held.
    await db.transaction(async (tx) => {
      if (marks.length)
        added = await tx
          .insert(ipPortsLeft)
          .values(marks)
          .onConflictDoNothing()
          .returning({ kind: ipPortsLeft.kind, id: ipPortsLeft.workloadId });
      await tx
        .update(ipAssignments)
        .set({ releasedAt: at, releasedBy: opts.actor, releaseOpen: true })
        .where(eq(ipAssignments.id, row.id));
    });
    // Only now: whatever renders from here on no longer sees the address.
    const busy = row.appId ? [] : await busyDatabases(row, workloads.dbs);
    added.push(...busy);
    try {
      await takeOff(row);
    } catch (e) {
      // Still on the server: the team keeps it until a release goes through.
      await db.transaction(async (tx) => {
        for (const m of added)
          await tx
            .delete(ipPortsLeft)
            .where(
              and(
                eq(ipPortsLeft.assignmentId, row.id),
                eq(ipPortsLeft.kind, m.kind),
                eq(ipPortsLeft.workloadId, m.id),
              ),
            );
        await tx
          .update(ipAssignments)
          .set({ releasedAt: null, releasedBy: null, releaseOpen: false })
          .where(eq(ipAssignments.id, row.id));
      });
      // Its networks may already leave from the server's address.
      await moveNetworks(row.serverId, row.teamId, row.address).catch((undo) =>
        console.warn(
          `[deplo] undoing the release of ${row.address} failed:`,
          undo,
        ),
      );
      throw e;
    }
    for (const { id } of busy) void reapplyWhenFree(id);
    await settleRelease(row, workloads, opts);
  });
}

/** Goes on with a release a restart cut short, from wherever it stopped: every step can run again. */
export async function finishRelease(assignmentId: string): Promise<void> {
  const db = getDb();
  const open = () =>
    db
      .select()
      .from(ipAssignments)
      .where(
        and(
          eq(ipAssignments.id, assignmentId),
          eq(ipAssignments.releaseOpen, true),
        ),
      );
  const [found] = await open();
  if (!found) return;
  await withKeyedLock(poolLock(found.serverId), async () => {
    const [row] = await open();
    if (!row) return;
    const freed = await takeOff(row);
    // Given again since: nobody else was on it then, and its ports are its new holder's.
    const workloads = freed ? await mayHavePorts(row) : { apps: [], dbs: [] };
    await settleRelease(row, workloads, { actor: row.releasedBy ?? "Deplo" });
  });
}

/** Off the server, unless somebody was given it since: then only the networks are put right. */
async function takeOff(row: Released): Promise<boolean> {
  await moveNetworks(row.serverId, row.teamId, row.address);
  if ((await heldOn(row.serverId)).some((h) => h.address === row.address))
    return false;
  await unbind(row.serverId, row.address);
  return true;
}

/** The address is off the server: the names and the ports of what used it follow. */
async function settleRelease(
  row: Released,
  workloads: Awaited<ReturnType<typeof mayHavePorts>>,
  opts: { actor: string; onSaved?: () => void },
): Promise<void> {
  const bounds = await teamBounds(row.teamId);
  await recordRelease(
    row,
    activityText("teams.ipReleased", { address: row.address }),
    opts.actor,
  );
  const moved = await moveTeamNames(
    row.serverId,
    row.teamId,
    row.address,
    opts.actor,
  );
  opts.onSaved?.();
  await reapplyPorts(row, workloads, opts.actor, bounds);
  if (!row.appId) await rehostPublicDatabases(row.serverId, row.teamId);
  await rerouteMoved(moved, bounds);
  await followServerRecords(row.serverId, { teamId: row.teamId });
  await getDb()
    .update(ipAssignments)
    .set({ releaseOpen: false })
    .where(eq(ipAssignments.id, row.id));
}
