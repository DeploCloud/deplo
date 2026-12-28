import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  apps as appsTable,
  appBuild as appBuildTable,
  appBuildMethodSettings as appBuildMethodSettingsTable,
} from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { actorName } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { getServerById, listServersForTeam } from "../servers/roster";
import { assertServerAccessibleTx } from "../servers/team-access";
import { loadAppGraph } from "../app-graph-load";
import { buildToRow, methodSettingsToRow } from "../app-graph-rows/build";
import { requireAppCapability } from "../node-access";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { markPendingChanges } from "../pending-changes";
import { assertContainerPort } from "./ports";
import { assertRootDirectory } from "./source-guards";
import type { BuildConfig } from "../../types/build";
import { userError } from "../../i18n/user-error";
import { assertNotRefused } from "../hosting/userns";
import { assertServerChoiceAllowed } from "../team-lifecycle/ceiling";

// build.port is only which container port Traefik routes to, so it is not behind the expose-ports grant.
export async function updateAppBuild(
  id: string,
  build: Partial<BuildConfig>,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  assertContainerPort(build.port);
  assertRootDirectory(build.rootDirectory);
  const actor = await actorName();
  let portBefore: number | null = null;
  await getDb().transaction(async (tx) => {
    const existing = await loadAppGraph(id, tx);
    if (!existing || existing.teamId !== membership.teamId)
      throw userError("apps.notFound");
    portBefore = existing.build.port ?? null;

    const merged: BuildConfig = {
      ...existing.build,
      ...build,
      methodSettings: build.methodSettings ?? existing.build.methodSettings,
      buildCacheClearPending: existing.build.buildCacheClearPending,
    };
    await tx
      .update(appsTable)
      .set({ updatedAt: nowIso() })
      .where(eq(appsTable.id, id));
    await tx
      .update(appBuildTable)
      .set(buildToRow(id, merged))
      .where(eq(appBuildTable.appId, id));
    if (build.methodSettings) {
      await tx
        .update(appBuildMethodSettingsTable)
        .set(methodSettingsToRow(id, merged.methodSettings))
        .where(eq(appBuildMethodSettingsTable.appId, id));
    }
  });

  // Domains still routing to the OLD port follow the new one, or a green deploy answers 502 from another screen.
  if (portBefore != null && build.port != null && build.port !== portBefore) {
    const moved = await getDb()
      .update(domainsTable)
      .set({ port: build.port })
      .where(and(eq(domainsTable.appId, id), eq(domainsTable.port, portBefore)))
      .returning({ id: domainsTable.id });
    if (moved.length > 0)
      await recordActivity(
        "app",
        activityText("apps.movedDomains", {
          count: moved.length,
          port: build.port,
        }),
        actor,
        id,
      );
  }
  await markPendingChanges([id]);
  await recordActivity("app", activityText("apps.buildSettings"), actor, id);
}

export async function clearAppBuildCache(id: string): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();
  const project = await loadAppGraph(id);
  if (!project || project.teamId !== membership.teamId)
    throw userError("apps.notFound");
  await getDb()
    .update(appBuildTable)
    .set({ buildCacheClearPending: true })
    .where(eq(appBuildTable.appId, id));
  await getDb()
    .update(appsTable)
    .set({ updatedAt: nowIso() })
    .where(eq(appsTable.id, id));
  await recordActivity(
    "app",
    activityText("apps.buildCacheCleared", { app: project.name }),
    actor,
    id,
  );
}

export async function setAppBuildServer(
  id: string,
  // Left out keeps the current build server, so buildFallback can change alone.
  input: { buildServerId?: string | null; buildFallback?: boolean },
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();
  const project = await loadAppGraph(id);
  if (!project || project.teamId !== membership.teamId)
    throw userError("apps.notFound");

  let buildServerId: string | null =
    input.buildServerId === undefined ? (project.buildServerId ?? null) : null;
  // Automatic is a choice too: it would undo the server staff picked.
  if (
    input.buildServerId !== undefined &&
    (input.buildServerId || null) !== (project.buildServerId ?? null)
  )
    await assertServerChoiceAllowed(membership.teamId);
  if (input.buildServerId) {
    const changed = input.buildServerId !== project.buildServerId;
    const servers = await listServersForTeam(membership.teamId);
    const picked = servers.find((s) => s.id === input.buildServerId);
    if (!picked) throw userError("apps.server.notInTeam");
    if (picked.storageOnly) throw userError("apps.server.backupsOnlyBuild");
    if (picked.importOnly) throw userError("apps.server.migrationSource");
    if (changed) await assertNotRefused(picked);
    buildServerId = picked.id;
  }
  await getDb().transaction(async (tx) => {
    // The roster read above is not the gate: a revoke that landed since must win.
    if (input.buildServerId && buildServerId)
      await assertServerAccessibleTx(tx, buildServerId, membership.teamId);
    await tx
      .update(appsTable)
      .set({
        buildServerId,
        ...(input.buildFallback === undefined
          ? {}
          : { buildFallback: input.buildFallback }),
        updatedAt: nowIso(),
      })
      .where(
        and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)),
      );
  });

  const text =
    buildServerId === null
      ? activityText("apps.buildAuto", { app: project.name })
      : buildServerId === project.serverId
        ? activityText("apps.buildOwnServer", { app: project.name })
        : activityText("apps.buildOn", {
            app: project.name,
            server: (await getServerById(buildServerId))?.name ?? buildServerId,
          });
  await recordActivity("app", text, actor, id);
}
