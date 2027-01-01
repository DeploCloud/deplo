import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import { databases as databasesTable } from "../db/schema/control-plane/databases";
import { migrationRunItems as runItemsTable } from "../db/schema/control-plane/migration";
import { nowIso } from "../ids";
import { recordActivity } from "./activity";
import { actorName } from "../auth/current-user";
import { requireCapability } from "../membership";
import { loadAppGraph } from "./app-graph-load";
import { requireAppCapability } from "./node-access";
import { appOwnVolumeNames } from "./backups/project-descriptor";
import { inMigration } from "./migration-guard";
import { teardownOrQueue } from "./teardown-queue";
import { redeploy } from "./deployments/stack-actions";
import { deployments as deploymentsTable } from "../db/schema/control-plane/deployments";
import { messageOf } from "../utils";
import { UserError, userError } from "../i18n/user-error";
import { activityText } from "../i18n/activity-text";

export function assertDataCopyIntact(
  name: string,
  dataCopyError: string,
): void {
  // The copy itself starts and redeploys what it fills.
  if (!dataCopyError || inMigration()) return;
  throw userError("migrations.dataNotCopied", {
    name,
    error: dataCopyError.replace(/\.$/, ""),
  });
}

const UNFINISHED = "data did not finish copying";

// Set before the first byte, so a copy cut short can never pass for a whole one.
export async function markDataCopyStarted(
  target: DataCopyTarget,
  source: string,
): Promise<void> {
  await markDataCopyFailed(
    target,
    userError("migrations.copyUnfinished", { source }).message,
  );
}

export const isUnfinishedCopy = (dataCopyError: string) =>
  dataCopyError.endsWith(UNFINISHED);

type DataCopyTarget = { kind: "app" | "database"; id: string };

export async function markDataCopyFailed(
  target: DataCopyTarget,
  message: string,
  opts?: { unlessCopiedIn?: string },
): Promise<void> {
  if (
    opts?.unlessCopiedIn &&
    (await dataAlreadyCopiedInto(opts.unlessCopiedIn, target.id))
  )
    return;
  const text = message.trim() || userError("migrations.copyFailed").message;
  const write = async () => {
    if (target.kind === "app")
      await getDb()
        .update(appsTable)
        .set({ dataCopyError: text, updatedAt: nowIso() })
        .where(eq(appsTable.id, target.id));
    else
      await getDb()
        .update(databasesTable)
        .set({ dataCopyError: text })
        .where(eq(databasesTable.id, target.id));
  };
  // This flag is what refuses a deploy on empty storage: a lost write is an error, never a shrug.
  await write().catch(() => write());
}

export async function dataAlreadyCopiedInto(
  runId: string,
  targetId: string,
): Promise<boolean> {
  const rows = await getDb()
    .select({ id: runItemsTable.id })
    .from(runItemsTable)
    .where(
      and(
        eq(runItemsTable.runId, runId),
        eq(runItemsTable.targetId, targetId),
        eq(runItemsTable.sourceKind, "volume"),
        eq(runItemsTable.outcome, "created"),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function clearDataCopyError(
  target: DataCopyTarget,
): Promise<void> {
  try {
    if (target.kind === "app")
      await getDb()
        .update(appsTable)
        .set({ dataCopyError: "", updatedAt: nowIso() })
        .where(eq(appsTable.id, target.id));
    else
      await getDb()
        .update(databasesTable)
        .set({ dataCopyError: "" })
        .where(eq(databasesTable.id, target.id));
  } catch {}
}

const deployAnyway = async (appId: string): Promise<string> =>
  (await redeploy(appId)).id;

export async function acceptDataCopyLoss(
  target: DataCopyTarget,
): Promise<void> {
  const actor = await actorName();
  if (target.kind === "app") {
    const { membership } = await requireAppCapability(target.id, "deploy_apps");
    const app = await loadAppGraph(target.id);
    const heldMove =
      app?.teamId === membership.teamId ? app.migrateFromServerId : null;
    const [row] = await getDb()
      .update(appsTable)
      .set({
        dataCopyError: "",
        migrateFromServerId: null,
        updatedAt: nowIso(),
      })
      .where(
        and(
          eq(appsTable.id, target.id),
          eq(appsTable.teamId, membership.teamId),
        ),
      )
      .returning({ name: appsTable.name });
    if (!row) throw userError("apps.notFound");
    if (app && heldMove)
      await teardownOrQueue({
        serverId: heldMove,
        deployKey: app.slug,
        projectLabel: app.id,
        label: app.name,
        teamId: app.teamId,
        reclaimVolumes: appOwnVolumeNames(app),
      }).catch(() => {});
    const data = heldMove ? "server" : "migration";
    await recordActivity(
      "app",
      activityText("apps.dataLossAccepted", { app: row.name, data }),
      actor,
      target.id,
    );
    // The same click deploys it; Activity says "Deployed" only once that deploy is done.
    void deployAnyway(target.id)
      .then((depId) => sayWhenDeployed(depId, row.name, data, actor, target.id))
      .catch((e) =>
        recordActivity(
          "app",
          activityText("apps.dataLossDeployFailed", {
            app: row.name,
            data,
            error: e instanceof UserError ? e : messageOf(e),
          }),
          actor,
          target.id,
        ),
      )
      .catch(() => {});
    return;
  }
  const { teamId } = await requireCapability("control_databases");
  const [row] = await getDb()
    .update(databasesTable)
    .set({ dataCopyError: "" })
    .where(
      and(eq(databasesTable.id, target.id), eq(databasesTable.teamId, teamId)),
    )
    .returning({ name: databasesTable.name });
  if (!row) throw userError("databases.notFound");
  await recordActivity(
    "database",
    activityText("databases.dataLossAccepted", { database: row.name }),
    actor,
    null,
    teamId,
    null,
    target.id,
  );
}

// How often a deploy's outcome is read, and for how long: a deploy has 30 minutes.
const DEPLOYED_POLL_MS = 2_000;
const DEPLOYED_WAIT_MS = 35 * 60_000;

/** Says in Activity how the deploy "Deploy anyway" started ended, once it has. */
async function sayWhenDeployed(
  depId: string,
  name: string,
  data: "server" | "migration",
  actor: string,
  appId: string,
): Promise<void> {
  for (const end = Date.now() + DEPLOYED_WAIT_MS; Date.now() < end;) {
    const [d] = await getDb()
      .select({ status: deploymentsTable.status })
      .from(deploymentsTable)
      .where(eq(deploymentsTable.id, depId))
      .limit(1);
    if (!d) return;
    if (d.status === "ready")
      return recordActivity(
        "app",
        activityText("apps.dataLossDeployed", { app: name, data }),
        actor,
        appId,
      );
    if (d.status === "error" || d.status === "canceled")
      return recordActivity(
        "app",
        activityText("apps.dataLossDeployEnded", {
          app: name,
          data,
          status: d.status,
        }),
        actor,
        appId,
      );
    await new Promise((r) => setTimeout(r, DEPLOYED_POLL_MS).unref?.());
  }
}
