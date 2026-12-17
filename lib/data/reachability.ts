import "server-only";

import { and, eq, ne } from "drizzle-orm";

import { getDb } from "../db/client";
import { activityText, type ActivityText } from "../i18n/activity-text";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { databases as databasesTable } from "../db/schema/control-plane/databases";
import { appNetwork } from "../deploy/network";
import { stackName } from "../deploy/deploy-key";
import { usesAsHost } from "../deploy/cross-network";
import { appEnv } from "../deploy/build/deploy-env";
import type { Placement } from "./name-clash";
import { recordActivity } from "./activity";

export interface LostNeighbour {
  name: string;
  kind: "database" | "app";
}

async function safeEnv(appId: string): Promise<Record<string, string>> {
  try {
    return await appEnv(appId);
  } catch {
    return {};
  }
}

export async function neighboursLostByMove(
  appId: string,
  to: Omit<Placement, "serverId">,
): Promise<LostNeighbour[]> {
  const db = getDb();
  const [app] = await db
    .select({
      teamId: appsTable.teamId,
      serverId: appsTable.serverId,
      environmentId: appsTable.environmentId,
      compose: appsTable.compose,
    })
    .from(appsTable)
    .where(eq(appsTable.id, appId))
    .limit(1);
  if (!app) return [];
  const from = appNetwork(app);
  const after = appNetwork({
    teamId: app.teamId,
    environmentId: to.environmentId,
  });
  if (from === after) return [];

  const env = await safeEnv(appId);
  const compose = (app.compose ?? "").toLowerCase();
  const names = (name: string): boolean =>
    compose.includes(name.toLowerCase()) ||
    Object.entries(env).some(([k, v]) => usesAsHost(k, v, name));

  const [dbs, apps] = await Promise.all([
    db
      .select({
        host: databasesTable.host,
        teamId: databasesTable.teamId,
        environmentId: databasesTable.environmentId,
        serverId: databasesTable.serverId,
      })
      .from(databasesTable)
      .where(eq(databasesTable.teamId, app.teamId)),
    db
      .select({
        slug: appsTable.slug,
        compose: appsTable.compose,
        teamId: appsTable.teamId,
        environmentId: appsTable.environmentId,
        serverId: appsTable.serverId,
      })
      .from(appsTable)
      .where(and(eq(appsTable.teamId, app.teamId), ne(appsTable.id, appId))),
  ]);

  const out: LostNeighbour[] = [];
  for (const d of dbs) {
    if (d.serverId !== app.serverId) continue;
    if (appNetwork(d) !== from || appNetwork(d) === after) continue;
    if (names(d.host)) out.push({ name: d.host, kind: "database" });
  }
  for (const n of apps) {
    if (n.serverId !== app.serverId) continue;
    if (appNetwork(n) !== from || appNetwork(n) === after) continue;
    const { composeNamesOnNetwork } =
      await import("../deploy/compose-stack/compose-read");
    const claimed = n.compose?.trim()
      ? composeNamesOnNetwork(n.compose)
      : [stackName(n.slug)];
    for (const name of claimed)
      if (names(name)) out.push({ name, kind: "app" });
  }
  return out;
}

/** Read BEFORE the move, since the row then names where it went; the returned call records it after. */
export async function lostNeighboursNotice(
  appIds: string[],
  to: Omit<Placement, "serverId">,
): Promise<() => Promise<void>> {
  const found: { id: string; lost: LostNeighbour[] }[] = [];
  for (const id of appIds) {
    const lost = await neighboursLostByMove(id, to).catch(() => []);
    if (lost.length > 0) found.push({ id, lost });
  }
  return async () => {
    for (const { id, lost: before } of found) {
      try {
        const lost = await stillApart(before, to);
        if (lost.length === 0) continue;
        const [row] = await getDb()
          .select({ name: appsTable.name })
          .from(appsTable)
          .where(eq(appsTable.id, id))
          .limit(1);
        await recordActivity(
          "app",
          lostNeighbourMessage(row?.name ?? id, lost),
          "Deplo",
          id,
          to.teamId,
        );
      } catch {}
    }
  };
}

// A database that came along, or right after with the last app using it, was never lost.
async function stillApart(
  lost: LostNeighbour[],
  to: Omit<Placement, "serverId">,
): Promise<LostNeighbour[]> {
  const rows = await getDb()
    .select({
      host: databasesTable.host,
      teamId: databasesTable.teamId,
      environmentId: databasesTable.environmentId,
    })
    .from(databasesTable)
    .where(eq(databasesTable.teamId, to.teamId));
  const here = new Set(
    rows.filter((d) => appNetwork(d) === appNetwork(to)).map((d) => d.host),
  );
  return lost.filter((l) => l.kind !== "database" || !here.has(l.name));
}

function lostNeighbourMessage(
  appName: string,
  lost: LostNeighbour[],
): ActivityText {
  return activityText("folders.lostNeighbours", {
    app: appName,
    names: lost.map((l) => `\`${l.name}\``).join(", "),
    count: lost.length,
  });
}
