import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  appPreviews as appPreviewsTable,
  deployments as deploymentsTable,
} from "../../db/schema/control-plane/deployments";
import { suspensionRunning } from "../../db/schema/control-plane/identity";
import {
  startContainer,
  stopContainer,
} from "../../deploy/build/stack-lifecycle";
import { serverErrorText } from "../../infra/server-health";
import { setAppStatus, startAppStack } from "../apps/lifecycle";
import { switchDatabaseStack } from "../databases/lifecycle";
import { freeAfterStop } from "../ip-pool/assign";
import {
  IN_PROGRESS,
  stopDeploymentRun,
} from "../deployments/cancel-and-delete";

export type Kind = "app" | "database" | "preview";
export interface Running {
  kind: Kind;
  id: string;
}

export interface TeamSwitchResult {
  /** What did not stop or start; the rest changed state anyway. */
  failed: { kind: Kind; name: string; error: string }[];
}

// An App mid-deploy counts as running only when it ran before the deploy.
export function isRunning(a: { status: string; before: string | null }) {
  return (
    ["active", "starting", "restoring"].includes(a.status) ||
    (["building", "queued"].includes(a.status) && a.before === "active")
  );
}

/** Read after the suspension is set, so a deploy that slipped in before it is caught here. */
export async function stopInFlight(appIds: string[]): Promise<void> {
  if (!appIds.length) return;
  const inFlight = await getDb()
    .select({ id: deploymentsTable.id, appId: deploymentsTable.appId })
    .from(deploymentsTable)
    .where(
      and(
        inArray(deploymentsTable.appId, appIds),
        inArray(deploymentsTable.status, IN_PROGRESS),
      ),
    );
  for (const d of inFlight) await stopDeploymentRun(d.id, d.appId);
}

// Null when the App, database or preview is gone: nothing is left to switch.
async function target(r: Running) {
  const db = getDb();
  if (r.kind === "app") {
    const [a] = await db
      .select({ name: appsTable.name, slug: appsTable.slug })
      .from(appsTable)
      .where(eq(appsTable.id, r.id))
      .limit(1);
    return (
      a && {
        name: a.name,
        stop: async () => {
          await stopContainer(a.slug);
          await setAppStatus(r.id, "idle");
        },
        start: async () => {
          await setAppStatus(r.id, "starting");
          try {
            await startAppStack(r.id, a.slug);
          } catch (e) {
            await setAppStatus(r.id, "idle");
            throw e;
          }
          await setAppStatus(r.id, "active");
        },
      }
    );
  }
  if (r.kind === "database") {
    const [d] = await db
      .select({
        id: databasesTable.id,
        name: databasesTable.name,
        host: databasesTable.host,
        serverId: databasesTable.serverId,
      })
      .from(databasesTable)
      .where(eq(databasesTable.id, r.id))
      .limit(1);
    return (
      d && {
        name: d.name,
        stop: () => switchDatabaseStack(d, false),
        start: () => switchDatabaseStack(d, true),
      }
    );
  }
  const [p] = await db
    .select({ key: appPreviewsTable.deployKey })
    .from(appPreviewsTable)
    .where(
      and(eq(appPreviewsTable.id, r.id), isNull(appPreviewsTable.tornDownAt)),
    )
    .limit(1);
  return (
    p && {
      name: p.key,
      stop: () => stopContainer(p.key),
      start: () => startContainer(p.key),
    }
  );
}

// Databases come up before the Apps that use them, and go down after.
const ORDER: Record<Kind, number> = { database: 0, app: 1, preview: 2 };
const byOrder = (rows: Running[], dir: 1 | -1) =>
  [...rows].sort((a, b) => dir * (ORDER[a.kind] - ORDER[b.kind]));

/** Stops each row; one its server did not stop keeps the error, and the lifecycle sweep tries again. */
export async function stopRows(rows: Running[]): Promise<TeamSwitchResult> {
  const failed: TeamSwitchResult["failed"] = [];
  for (const r of byOrder(rows, -1)) {
    const t = await target(r);
    const mine = and(
      eq(suspensionRunning.kind, r.kind),
      eq(suspensionRunning.id, r.id),
    );
    const [before] = await getDb()
      .select({ stopError: suspensionRunning.stopError })
      .from(suspensionRunning)
      .where(mine);
    let stopError: string | null = null;
    try {
      await t?.stop();
    } catch (e) {
      stopError = serverErrorText(e);
      failed.push({ kind: r.kind, name: t!.name, error: stopError });
    }
    await getDb().update(suspensionRunning).set({ stopError }).where(mine);
    if (r.kind === "app" && before?.stopError && !stopError)
      await freeAfterStop(r.id);
  }
  return { failed };
}

export async function startRows(rows: Running[]): Promise<TeamSwitchResult> {
  const failed: TeamSwitchResult["failed"] = [];
  for (const r of byOrder(rows, 1)) {
    const t = await target(r);
    try {
      await t?.start();
    } catch (e) {
      failed.push({ kind: r.kind, name: t!.name, error: serverErrorText(e) });
    }
  }
  return { failed };
}

/** What a suspension remembered: the team's own (appId null) or one App's. */
export async function remembered(
  teamId: string,
  appId: string | null,
): Promise<Running[]> {
  const rows = await getDb()
    .select({ kind: suspensionRunning.kind, id: suspensionRunning.id })
    .from(suspensionRunning)
    .where(
      and(
        eq(suspensionRunning.teamId, teamId),
        appId
          ? eq(suspensionRunning.appId, appId)
          : isNull(suspensionRunning.appId),
      ),
    );
  return rows as Running[];
}
