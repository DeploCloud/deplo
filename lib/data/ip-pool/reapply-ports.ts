import "server-only";

import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { getDb } from "../../db/client";
import {
  appPorts as appPortsTable,
  apps as appsTable,
} from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  suspensionRunning,
  teams as teamsTable,
} from "../../db/schema/control-plane/identity";
import {
  ipAssignments,
  type PortsKind,
} from "../../db/schema/control-plane/network";
import { activityText, type ActivityText } from "../../i18n/activity-text";
import { rerouteApp } from "../../deploy/build/reroute";
import { stackPublishesOn } from "../../deploy/build/stack-yaml";
import { rerouteDatabase } from "../databases/stack";
import { dispatchInstanceAlert } from "../../notify/dispatch";
import { localized } from "../../notify/text";
import { usesComposeStack } from "../../utils";
import { recordActivity } from "../activity";
import { withKeyedLock } from "../keyed-mutex";
import { getServerById } from "../servers/roster";
import {
  appReadOnly,
  teamBounds,
  type TeamBounds,
} from "../team-lifecycle/bounds";
import { releasesWaitingOn, stopWaiting } from "./binding";
import { mayHavePorts, mayPublishOn, type Released } from "./ports-on-address";
import { readStack } from "./foreign";

/** In the team's Activity, and the App's while it is still in it; a deleted team has none. */
export async function recordRelease(
  row: Released,
  text: ActivityText,
  actor: string,
): Promise<void> {
  const db = getDb();
  if (!(await db.$count(teamsTable, eq(teamsTable.id, row.teamId)))) return;
  const own =
    row.appId &&
    (await db.$count(
      appsTable,
      and(eq(appsTable.id, row.appId), eq(appsTable.teamId, row.teamId)),
    ));
  await recordActivity(
    "instance",
    text,
    actor,
    own ? row.appId : null,
    row.teamId,
  );
}

export async function reapplyWhenFree(id: string): Promise<void> {
  await withKeyedLock(id, async () => {
    const [now] = await getDb()
      .select({
        status: databasesTable.status,
        serverId: databasesTable.serverId,
      })
      .from(databasesTable)
      .where(eq(databasesTable.id, id));
    // A stopped one is rendered at its Start.
    if (
      now?.status === "running" &&
      (await releasesWaitingOn("database", id, now.serverId)).length > 0
    )
      await rerouteDatabase(id);
  }).catch((e) =>
    console.warn(`[deplo] moving ${id} off a released address:`, e),
  );
}

// Running ports would stay on the unbound address: they move now, not at the next deploy (decision 2026-12-25).
export async function reapplyPorts(
  row: Released,
  { apps, dbs }: Awaited<ReturnType<typeof mayHavePorts>>,
  actor: string,
  bounds: TeamBounds,
): Promise<void> {
  const db = getDb();
  const [withPorts, unstopped] = await Promise.all([
    db
      .selectDistinct({ id: appPortsTable.appId })
      .from(appPortsTable)
      .where(
        inArray(
          appPortsTable.appId,
          apps.map((a) => a.id),
        ),
      ),
    db
      .select({ id: suspensionRunning.id })
      .from(suspensionRunning)
      .where(
        and(
          eq(suspensionRunning.kind, "app"),
          inArray(
            suspensionRunning.id,
            apps.map((a) => a.id),
          ),
          isNotNull(suspensionRunning.stopError),
        ),
      ),
  ]);
  const ported = new Set(withPorts.map((p) => p.id));
  const stopFailed = new Set(unstopped.map((u) => u.id));
  const names: string[] = [];
  let left = false;
  const attempt = async (
    kind: PortsKind,
    w: { id: string; name: string; teamId: string },
    mayStay: () => Promise<boolean>,
  ) => {
    try {
      if (!(await mayStay()))
        return await stopWaiting(kind, w.id, eq(ipAssignments.id, row.id));
    } catch (e) {
      console.warn(`[deplo] moving ${w.name}'s ports off ${row.address}:`, e);
    }
    left = true;
    // The team reads only its own names.
    if (w.teamId === row.teamId) names.push(w.name);
  };
  for (const app of apps)
    await attempt("app", app, async () => {
      const elsewhere = app.serverId !== row.serverId;
      // A render would start a suspended App, and one moving away renders on its new server.
      const theirs =
        app.teamId === row.teamId ? bounds : await teamBounds(app.teamId);
      if (
        !elsewhere &&
        !stopFailed.has(app.id) &&
        !appReadOnly(theirs, app.id)
      ) {
        // Ports taken off since its last deploy, or a source changed since, still show in the stack.
        const publishes =
          app.marked ||
          usesComposeStack({ ...app, repo: null }) ||
          ported.has(app.id) ||
          stackPublishesOn(
            (await readStack(row.serverId, app.slug)).yaml,
            row.address,
          );
        if (!publishes || (await rerouteApp(app.id)) !== "deferred")
          return false;
      }
      return mayPublishOn(app.id, row, stopFailed.has(app.id), app.marked);
    });
  for (const d of dbs)
    await attempt("database", d, async () => {
      const [now] = await db
        .select({ status: databasesTable.status })
        .from(databasesTable)
        .where(eq(databasesTable.id, d.id));
      // One being created moves off when it is up (provision.ts): its lock is held for the whole pull.
      if (now?.status === "provisioning") return true;
      if (now?.status === "error") {
        const stack = await readStack(row.serverId, d.host);
        return (
          stack.exists &&
          (d.marked || stackPublishesOn(stack.yaml, row.address))
        );
      }
      if (now?.status !== "running") return false;
      return withKeyedLock(
        d.id,
        async () => (await rerouteDatabase(d.id)) === "deferred",
      );
    });
  if (!left) return;
  if (names.length > 0)
    await recordRelease(
      row,
      activityText("teams.ipPortsNotMoved", {
        address: row.address,
        names: names.join(", "),
      }),
      actor,
    );
  await alertPortsNotMoved(row);
}

/** Tells the staff an address still has ports on it that are not its holder's. */
export async function alertPortsNotMoved(
  row: Pick<Released, "id" | "serverId" | "address">,
): Promise<void> {
  const server = await getServerById(row.serverId);
  dispatchInstanceAlert({
    key: "ip_ports_not_moved",
    serverId: row.serverId,
    dedupe: { id: row.id, state: "left" },
    ...localized((t) => ({
      title: t("servers.portsNotMoved.title", { address: row.address }),
      body: t("servers.portsNotMoved.body", {
        address: row.address,
        server: server?.name ?? row.serverId,
      }),
    })),
    path: `/settings/servers/${row.serverId}?tab=network`,
  });
}
