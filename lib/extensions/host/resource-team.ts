import "server-only";

import { eq } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";

import { getDb } from "../../db/client";
import { apps } from "../../db/schema/control-plane/apps";
import { backupRuns, backups } from "../../db/schema/control-plane/backups";
import { cronJobs, cronRuns } from "../../db/schema/control-plane/crons";
import { databases } from "../../db/schema/control-plane/databases";
import {
  appPreviews,
  deployments,
} from "../../db/schema/control-plane/deployments";
import {
  appBasicAuthUsers,
  domains,
} from "../../db/schema/control-plane/domains";
import { envVars } from "../../db/schema/control-plane/env-vars";
import { registries } from "../../db/schema/control-plane/integrations";
import { notificationChannels } from "../../db/schema/control-plane/notifications";
import {
  environments,
  folders,
  projects,
} from "../../db/schema/control-plane/projects";

type Find = (id: string) => Promise<string | null>;

const owned =
  (table: PgTable & { id: PgColumn; teamId: PgColumn }): Find =>
  async (id) => {
    const [row] = await getDb()
      .select({ teamId: table.teamId })
      .from(table)
      .where(eq(table.id, id));
    return (row?.teamId as string | undefined) ?? null;
  };

const ofApp =
  (table: PgTable & { id: PgColumn; appId: PgColumn }): Find =>
  async (id) => {
    const [row] = await getDb()
      .select({ teamId: apps.teamId })
      .from(table)
      .innerJoin(apps, eq(apps.id, table.appId))
      .where(eq(table.id, id));
    return row?.teamId ?? null;
  };

const environment: Find = async (id) => {
  const [row] = await getDb()
    .select({ teamId: projects.teamId })
    .from(environments)
    .innerJoin(projects, eq(projects.id, environments.projectId))
    .where(eq(environments.id, id));
  return row?.teamId ?? null;
};

// The input fields that name one resource whatever the action, the narrowest first.
const BY_FIELD: Record<string, Find> = {
  appId: owned(apps),
  databaseId: owned(databases),
  environmentId: environment,
  projectId: owned(projects),
  folderId: owned(folders),
  parentId: owned(folders),
  deploymentId: ofApp(deployments),
  domainId: ofApp(domains),
  runId: owned(backupRuns),
  scheduleId: owned(backups),
};

// What a bare `id` names, by action.
const BY_ID: Record<string, Find> = {
  "folders.organize": owned(folders),
  "folders.delete": owned(folders),
  "projects.organize": owned(projects),
  "projects.delete": owned(projects),
  "environments.manage": environment,
  "apps.deploy.cancel": ofApp(deployments),
  "domains.write": ofApp(domains),
  "domains.delete": ofApp(domains),
  "apps.env.write": ofApp(envVars),
  "apps.env.delete": ofApp(envVars),
  "apps.basic_auth.write": ofApp(appBasicAuthUsers),
  "apps.crons.manage": owned(cronJobs),
  "apps.previews.manage": ofApp(appPreviews),
  "backups.schedule.write": owned(backups),
  "notifications.manage": owned(notificationChannels),
  "registries.manage": owned(registries),
};

const text = (v: unknown): string | null =>
  typeof v === "string" && v ? v : null;

/** The team of the resource a call names, for a run that has no team of its own; null when it names none Deplo has. */
export async function teamOfResource(
  action: string,
  input: unknown,
): Promise<string | null> {
  const fields = (input ?? {}) as Record<string, unknown>;
  const id = text(fields.id);
  const byId =
    action === "apps.crons.manage" && fields.op === "cancel"
      ? owned(cronRuns)
      : Object.hasOwn(BY_ID, action)
        ? BY_ID[action]
        : null;
  if (id && byId) return byId(id);
  for (const [name, find] of Object.entries(BY_FIELD)) {
    const value = text(fields[name]);
    if (value) return find(value);
  }
  return null;
}
