import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  projects as projectsTable,
  environments as environmentsTable,
} from "../../db/schema/control-plane/projects";
import { getCurrentUser } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { currentMemberScope, requireCapability } from "../../membership";
import { recordActivity } from "../activity";
import { activityText, type ActivityText } from "../../i18n/activity-text";
import { reapplyNetworkAfterMove } from "../../deploy/build/reroute";
import { lostNeighboursNotice } from "../reachability";
import {
  CLASH_SUBJECT,
  assertNoNameClash,
  withNetworkLock,
} from "../name-clash";
import { composeNamesOnNetwork } from "../../deploy/compose-stack/compose-read";
import { stackName } from "../../deploy/deploy-key";
import { requireAppCapability, requireNodeCapability } from "../node-access";
import { inProjectScope } from "../../auth/request-context";
import { appInScope } from "../node-scope";
import { assertContainerNotMigrating } from "../migration-guard";
import { userError } from "../../i18n/user-error";

export async function defaultEnvironmentFor(
  projectId: string,
): Promise<{ id: string; name: string } | null> {
  const rows = await getDb()
    .select({
      id: environmentsTable.id,
      name: environmentsTable.name,
      isDefault: environmentsTable.isDefault,
      position: environmentsTable.position,
    })
    .from(environmentsTable)
    .where(eq(environmentsTable.projectId, projectId));
  if (rows.length === 0) return null;
  const def =
    rows.find((e) => e.isDefault) ??
    [...rows].sort((a, b) => a.position - b.position)[0];
  return { id: def.id, name: def.name };
}

export async function moveAppToProject(
  appId: string,
  projectId: string | null,
): Promise<void> {
  const { teamId } = await requireAppCapability(appId, "move_apps");
  const userName = (await getCurrentUser())?.name ?? "Someone";
  const s = (
    await getDb()
      .select({
        id: appsTable.id,
        name: appsTable.name,
        projectId: appsTable.projectId,
      })
      .from(appsTable)
      .where(and(eq(appsTable.id, appId), eq(appsTable.teamId, teamId)))
      .limit(1)
  )[0];
  if (!s) throw userError("apps.notFound");
  if ((s.projectId ?? null) === projectId) return;
  if (
    !appInScope(await currentMemberScope(), {
      id: appId,
      folderId: null,
      projectId,
      environmentId: null,
    })
  )
    throw userError(projectId ? "projects.notFound" : "projects.appOutOfScope");
  let msg: ActivityText;
  let environmentId: string | null = null;
  if (projectId) {
    const p = (
      await getDb()
        .select({ name: projectsTable.name })
        .from(projectsTable)
        .where(
          and(
            eq(projectsTable.id, projectId),
            eq(projectsTable.teamId, teamId),
          ),
        )
        .limit(1)
    )[0];
    if (!p || !inProjectScope(projectId)) throw userError("projects.notFound");
    await assertContainerNotMigrating("project", projectId);
    const env = await defaultEnvironmentFor(projectId);
    environmentId = env?.id ?? null;
    await requireNodeCapability(
      env
        ? { kind: "environment", id: env.id }
        : { kind: "project", id: projectId },
      "move_apps",
    );
    msg = env
      ? activityText("projects.movedInto", {
          app: s.name,
          project: p.name,
          environment: env.name,
        })
      : activityText("projects.movedIntoNoEnv", {
          app: s.name,
          project: p.name,
        });
  } else {
    await requireCapability("move_apps");
    msg = activityText("projects.movedOut", { app: s.name });
  }
  const lostNotice = await lostNeighboursNotice([appId], {
    teamId,
    environmentId,
  });
  await withNetworkLock({ teamId, environmentId }, async () => {
    await assertAppNamesFreeAt(appId, teamId, environmentId);
    await getDb()
      .update(appsTable)
      .set({
        projectId,
        environmentId,
        ...(projectId ? { folderId: null } : {}),
        updatedAt: nowIso(),
      })
      .where(eq(appsTable.id, appId));
  });
  await reapplyNetworkAfterMove([appId]);
  await lostNotice();
  await recordActivity("project", msg, userName, appId, teamId);
}

export async function moveAppToEnvironment(
  appId: string,
  environmentId: string,
): Promise<void> {
  const { teamId } = await requireAppCapability(appId, "move_apps");
  const userName = (await getCurrentUser())?.name ?? "Someone";
  const s = (
    await getDb()
      .select({
        id: appsTable.id,
        name: appsTable.name,
        environmentId: appsTable.environmentId,
      })
      .from(appsTable)
      .where(and(eq(appsTable.id, appId), eq(appsTable.teamId, teamId)))
      .limit(1)
  )[0];
  if (!s) throw userError("apps.notFound");
  if ((s.environmentId ?? null) === environmentId) return;
  const env = (
    await getDb()
      .select({
        id: environmentsTable.id,
        name: environmentsTable.name,
        projectId: environmentsTable.projectId,
        projectName: projectsTable.name,
        teamId: projectsTable.teamId,
      })
      .from(environmentsTable)
      .innerJoin(
        projectsTable,
        eq(environmentsTable.projectId, projectsTable.id),
      )
      .where(eq(environmentsTable.id, environmentId))
      .limit(1)
  )[0];
  if (
    !env ||
    env.teamId !== teamId ||
    !inProjectScope(env.projectId) ||
    !appInScope(await currentMemberScope(), {
      id: appId,
      folderId: null,
      projectId: env.projectId,
      environmentId: env.id,
    })
  )
    throw userError("projects.environment.notFound");
  // Moving in is placing an App there: the destination's own grants decide, not only the source's.
  await requireNodeCapability({ kind: "environment", id: env.id }, "move_apps");
  await assertContainerNotMigrating("environment", environmentId);
  const lostNotice = await lostNeighboursNotice([appId], {
    teamId,
    environmentId: env.id,
  });
  await withNetworkLock({ teamId, environmentId: env.id }, async () => {
    await assertAppNamesFreeAt(appId, teamId, env.id);
    await getDb()
      .update(appsTable)
      .set({
        projectId: env.projectId,
        environmentId: env.id,
        folderId: null,
        updatedAt: nowIso(),
      })
      .where(eq(appsTable.id, appId));
  });
  await reapplyNetworkAfterMove([appId]);
  await lostNotice();
  await recordActivity(
    "project",
    activityText("projects.movedEnv", {
      app: s.name,
      environment: env.name,
      project: env.projectName,
    }),
    userName,
    appId,
    teamId,
  );
}

async function assertAppNamesFreeAt(
  appId: string,
  teamId: string,
  environmentId: string | null,
): Promise<void> {
  const [row] = await getDb()
    .select({
      slug: appsTable.slug,
      compose: appsTable.compose,
      serverId: appsTable.serverId,
    })
    .from(appsTable)
    .where(eq(appsTable.id, appId))
    .limit(1);
  if (!row) return;
  await assertNoNameClash({
    to: { teamId, environmentId, serverId: row.serverId },
    claims: row.compose?.trim()
      ? composeNamesOnNetwork(row.compose)
      : [stackName(row.slug)],
    exceptId: appId,
    subject: CLASH_SUBJECT.app,
  });
}
