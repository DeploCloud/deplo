import "server-only";

import { and, eq } from "drizzle-orm";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { activityText } from "../../i18n/activity-text";
import { rehostWildcard, wildcardEmbeddedIp } from "../../deploy/domains";
import { rerouteApp } from "../../deploy/build/reroute";
import { recordActivity } from "../activity";
import { followServerRecords } from "../dns-providers/follow";
import { syncProductionUrl } from "../domains/primary-domain";
import { renameRehosted } from "../domains/rehost";
import { repointRedirects } from "../domains/www-pairing";
import { serverWildcardIp } from "../servers/addresses";
import { getServerById } from "../servers/roster";
import { appReadOnly, type TeamBounds } from "../team-lifecycle/bounds";
import { heldOn, wildcardIpFor } from "./binding";

/** After an App changed hands with an address: its names and their DNS follow, and what runs is put on them. */
export async function rehostTeamNames(
  serverId: string,
  teamId: string,
  changed: string,
  actor: string,
): Promise<void> {
  await rerouteMoved(await moveTeamNames(serverId, teamId, changed, actor));
  await followServerRecords(serverId, { teamId });
}

// A generated name carries the address the App answers on, so it follows the assign or release like a rename.
export async function moveTeamNames(
  serverId: string,
  teamId: string,
  changed: string,
  actor: string,
): Promise<Set<string>> {
  const moved = new Set<string>();
  const server = await getServerById(serverId);
  if (!server) return moved;
  const held = await heldOn(serverId);
  // Only names on an address this change is about: the server's, the one that moved, the team's own.
  const ours = new Set([
    await serverWildcardIp(server),
    changed,
    ...held.filter((h) => h.teamId === teamId).map((h) => h.address),
  ]);
  const rows = await getDb()
    .select({
      id: domainsTable.id,
      name: domainsTable.name,
      appId: domainsTable.appId,
    })
    .from(domainsTable)
    .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId))
    .where(and(eq(appsTable.serverId, serverId), eq(appsTable.teamId, teamId)));
  let renamed = 0;
  let to = changed;
  for (const row of rows) {
    const from = wildcardEmbeddedIp(row.name);
    if (!from || !ours.has(from)) continue;
    const ip = await wildcardIpFor(server, { id: row.appId, teamId }, held);
    const name = ip ? rehostWildcard(row.name, ip) : row.name;
    if (name === row.name || !(await renameRehosted(row.id, name))) continue;
    await repointRedirects(row.appId, row.name, name, teamId);
    moved.add(row.appId);
    renamed++;
    to = ip!;
  }
  for (const appId of moved) await syncProductionUrl(appId);
  if (renamed > 0)
    await recordActivity(
      "instance",
      activityText("teams.ipNamesMoved", { count: renamed, address: to }),
      actor,
      null,
      teamId,
    );
  return moved;
}

export async function rerouteMoved(
  moved: Set<string>,
  bounds?: TeamBounds,
): Promise<void> {
  for (const appId of moved) {
    // A release never brings a suspended App up: its next render carries the name.
    if (bounds && appReadOnly(bounds, appId)) continue;
    // The rename is saved: a reroute that fails here lands with the App's next deploy.
    await rerouteApp(appId).catch((e) =>
      console.warn(`[deplo] reroute after an address change failed:`, e),
    );
  }
}
