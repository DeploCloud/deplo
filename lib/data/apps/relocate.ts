import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { getCurrentUser } from "../../auth/current-user";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { reapplyNetworkAfterMove } from "../../deploy/build/reroute";
import { appNetwork } from "../../deploy/network";
import { activityText } from "../../i18n/activity-text";
import { nowIso } from "../../ids";
import { hasCapability, reachesWholeTeam } from "../../membership";
import { recordActivity } from "../activity";
import { databaseUsesInTeam } from "../databases/usage";
import { reapplyDatabaseNetwork } from "../databases/environment-move";
import { namesTakenOnNetwork, withNetworkLock } from "../name-clash";
import { lostNeighboursNotice } from "../reachability";

interface Destination {
  teamId: string;
  environmentId: string | null;
}

interface Follower {
  id: string;
  name: string;
  appName: string;
}

// The databases beside these apps that no app staying behind uses: left there, they would serve nobody.
async function databasesFollowing(
  appIds: string[],
  to: Destination,
): Promise<Follower[]> {
  if (!(await hasCapability("configure_databases"))) return [];
  if (!(await reachesWholeTeam())) return [];
  const db = getDb();
  const after = appNetwork(to);
  const apps = await db
    .select({
      id: appsTable.id,
      teamId: appsTable.teamId,
      environmentId: appsTable.environmentId,
    })
    .from(appsTable)
    .where(eq(appsTable.teamId, to.teamId));
  const left = new Set(
    apps
      .filter((a) => appIds.includes(a.id))
      .map(appNetwork)
      .filter((n) => n !== after),
  );
  if (left.size === 0) return [];
  const used = await databaseUsesInTeam(to.teamId, { appIds });
  if (used.length === 0) return [];
  const ids = [...new Set(used.map((u) => u.databaseId))];
  const [rows, uses] = await Promise.all([
    db.select().from(databasesTable).where(inArray(databasesTable.id, ids)),
    databaseUsesInTeam(to.teamId, { databaseIds: ids }),
  ]);
  const staying = new Set(
    apps
      .filter((a) => !appIds.includes(a.id) && appNetwork(a) !== after)
      .map((a) => a.id),
  );
  const out: Follower[] = [];
  for (const d of rows) {
    if (!left.has(appNetwork(d))) continue;
    if (d.migrationRunId || d.status === "provisioning") continue;
    if (uses.some((u) => u.databaseId === d.id && staying.has(u.appId)))
      continue;
    const taken = await namesTakenOnNetwork(
      { ...to, serverId: d.serverId },
      d.id,
    );
    if (taken.has(d.host.trim().toLowerCase())) continue;
    out.push({
      id: d.id,
      name: d.name,
      appName: used.find((u) => u.databaseId === d.id)!.appName,
    });
  }
  return out;
}

/** Moves apps to another place of their team; a database only they use goes along (ADR-0028). */
export async function relocateApps(opts: {
  appIds: string[];
  to: Destination;
  set: Partial<
    Pick<
      typeof appsTable.$inferInsert,
      "folderId" | "projectId" | "environmentId"
    >
  >;
  assertNamesFree: () => Promise<void>;
}): Promise<void> {
  const { appIds, to } = opts;
  const lostNotice = await lostNeighboursNotice(appIds, to);
  let following: Follower[] = [];
  await withNetworkLock(to, async () => {
    await opts.assertNamesFree();
    following = await databasesFollowing(appIds, to);
    await getDb().transaction(async (tx) => {
      await tx
        .update(appsTable)
        .set({ ...opts.set, updatedAt: nowIso() })
        .where(
          and(inArray(appsTable.id, appIds), eq(appsTable.teamId, to.teamId)),
        );
      if (following.length > 0)
        await tx
          .update(databasesTable)
          .set({ environmentId: to.environmentId })
          .where(
            and(
              inArray(
                databasesTable.id,
                following.map((d) => d.id),
              ),
              eq(databasesTable.teamId, to.teamId),
            ),
          );
    });
  });
  // The placement IS the network (ADR-0028): databases first, so they answer when the app comes up.
  await reapplyDatabaseNetwork(following.map((d) => d.id));
  await reapplyNetworkAfterMove(appIds);
  await lostNotice();
  const actor = (await getCurrentUser())?.name ?? "Someone";
  for (const d of following)
    await recordActivity(
      "database",
      activityText("projects.databaseFollowed", {
        database: d.name,
        app: d.appName,
      }),
      actor,
      null,
      to.teamId,
      null,
      d.id,
    );
}
