import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { cronJobs as cronJobsTable } from "../../db/schema/control-plane/crons";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  canMountHostVolumes,
  requireActiveTeamId,
  requireCapability,
} from "../../membership";
import { userError } from "../../i18n/user-error";
import { loadAppGraph } from "../app-graph-load";
import { requireFolderCapabilityForApp } from "../folders/access";
import { hasAppCapability, requireAppCapability } from "../node-access";
import type { JobRow } from "./dto";

type Access = "read" | "write";

export async function gateApp(appId: string, access: Access = "write") {
  // An App Store update refuses every write to the app, never a look at its jobs.
  const looking =
    access === "read" && (await hasAppCapability(appId, "manage_crons"));
  await requireAppCapability(appId, looking ? "view" : "manage_crons");
  await requireFolderCapabilityForApp(appId, "manage_crons");
  const teamId = await requireActiveTeamId();
  const app = await loadAppGraph(appId);
  if (!app || app.teamId !== teamId) throw userError("apps.notFound");
  return { app, teamId };
}

// The runtime reads any number as a uid, so `00` and `+0` are root as much as `0` is.
function isRootId(id: string): boolean {
  const t = id.trim().toLowerCase();
  return t === "root" || (t !== "" && Number(t) === 0);
}

// Running as root on an app whose compose reaches the server is the host grant by another door.
export async function assertRunAsAllowed(
  app: { id: string } | null,
  user: string | null | undefined,
): Promise<void> {
  if (!app || !user) return;
  const [name, group = ""] = user.split(":");
  if (!isRootId(name) && !isRootId(group)) return;
  const row = (
    await getDb()
      .select({ hostReachBy: appsTable.hostReachBy })
      .from(appsTable)
      .where(eq(appsTable.id, app.id))
      .limit(1)
  )[0];
  if (row?.hostReachBy && !(await canMountHostVolumes()))
    throw userError("crons.rootNeedsHostFolders");
}

export async function gateDatabase(databaseId: string) {
  const { teamId } = await requireCapability("manage_crons");
  await requireCapability("open_database_console");
  const rows = await getDb()
    .select({ id: databasesTable.id, cronEnabled: databasesTable.cronEnabled })
    .from(databasesTable)
    .where(
      and(eq(databasesTable.id, databaseId), eq(databasesTable.teamId, teamId)),
    )
    .limit(1);
  if (rows.length === 0) throw userError("databases.notFound");
  return { teamId, database: rows[0] };
}

export async function gateJob(
  jobId: string,
  access: Access = "write",
): Promise<{
  job: JobRow;
  teamId: string;
  targetEnabled: boolean;
  app: Awaited<ReturnType<typeof gateApp>>["app"] | null;
}> {
  const teamId = await requireActiveTeamId();
  const rows = await getDb()
    .select()
    .from(cronJobsTable)
    .where(and(eq(cronJobsTable.id, jobId), eq(cronJobsTable.teamId, teamId)))
    .limit(1);
  const job = rows[0];
  if (!job) throw userError("crons.notFound");
  if (job.appId) {
    const { app } = await gateApp(job.appId, access);
    return { job, teamId, targetEnabled: app.cronEnabled, app };
  }
  if (job.databaseId) {
    const { database } = await gateDatabase(job.databaseId);
    return { job, teamId, targetEnabled: database.cronEnabled, app: null };
  }
  throw userError("crons.notFound");
}
