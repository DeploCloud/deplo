import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  apps as appsTable,
  appPorts as appPortsTable,
} from "../../db/schema/control-plane/apps";
import { actorName } from "../../auth/current-user";
import { newId, nowIso } from "../../ids";
import { requireExposePorts } from "../../membership";
import {
  MAX_PORT,
  MIN_USER_PORT,
  isValidExposePort,
} from "../../databases/ports";
import { MAX_PUBLISHED_PORTS } from "../../types/container";
import { hostPortClaimed, lockHostPorts } from "../host-ports";
import { appAddresses } from "../ip-pool/binding";
import { isHostingProfile } from "../hosting/profile";
import { portsToRows } from "../app-graph-rows/app";
import { requireAppCapability } from "../node-access";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import type { PublishedPort } from "../../types/container";
import { userError } from "../../i18n/user-error";

export function validatePorts(raw: PublishedPort[]): PublishedPort[] {
  const seen = new Set<string>();
  const out: PublishedPort[] = [];
  for (const p of raw) {
    const published = Number(p.published);
    const target = Number(p.target);
    if (!isValidExposePort(published))
      throw userError("apps.ports.publishedRange", {
        min: MIN_USER_PORT,
        max: MAX_PORT,
        port: String(p.published),
      });
    if (!Number.isInteger(target) || target < 1 || target > MAX_PORT)
      throw userError("apps.ports.targetInvalid", { port: String(p.target) });
    const protocol = p.protocol === "udp" ? "udp" : "tcp";
    const key = `${published}/${protocol}`;
    if (seen.has(key))
      throw userError("apps.ports.duplicate", { port: published });
    seen.add(key);
    out.push({
      id: p.id?.trim() || newId("prt"),
      published,
      target,
      protocol,
    });
  }
  if (out.length > MAX_PUBLISHED_PORTS)
    throw userError("apps.ports.tooMany", { max: MAX_PUBLISHED_PORTS });
  return out;
}

export async function setAppPorts(
  id: string,
  ports: PublishedPort[],
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");

  const actor = await actorName();
  const validated = validatePorts(ports);

  const [app] = await getDb()
    .select({ source: appsTable.source, serverId: appsTable.serverId })
    .from(appsTable)
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)));
  if (!app) throw userError("apps.notFound");
  if (app.source === "compose") throw userError("apps.ports.composeOwns");
  const address =
    (
      await appAddresses({
        id,
        teamId: membership.teamId,
        serverId: app.serverId,
      })
    )[0] ?? null;
  // A published port is reachable past the proxy, so it takes its own grant; in hosting, an address of the team's.
  if (ports.length > 0) {
    await requireExposePorts();
    if (!address && (await isHostingProfile()))
      throw userError("apps.ports.needsDedicatedIp");
  }

  // ponytail: rows only, no agent probe - a port something OUTSIDE Deplo holds
  // surfaces as docker's own refusal on the deploy, like a compose stack's does.
  await getDb().transaction(async (tx) => {
    await lockHostPorts(tx, app.serverId);
    for (const p of validated)
      // A host port is a singleton on a shared machine: the row that would collide can belong to another team.
      if (
        await hostPortClaimed(app.serverId, p.published, { appId: id }, tx, {
          address,
          protocol: p.protocol,
        })
      )
        throw userError("apps.ports.taken", { port: p.published });
    await tx.delete(appPortsTable).where(eq(appPortsTable.appId, id));
    const rows = portsToRows(id, validated);
    if (rows.length > 0) await tx.insert(appPortsTable).values(rows);
    await tx
      .update(appsTable)
      .set({ pendingChangesAt: nowIso(), updatedAt: nowIso() })
      .where(eq(appsTable.id, id));
  });
  await recordActivity("app", activityText("apps.ports"), actor, id);
}
