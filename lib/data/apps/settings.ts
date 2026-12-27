import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  deploymentScreenshots,
  deployments as deploymentsTable,
} from "../../db/schema/control-plane/deployments";
import { actorName } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { hasCapabilityAnywhere, requireCapability } from "../../membership";
import { healthCheckIssue } from "../../apps/health-check-model";
import {
  composeUpArgsIssue,
  parseComposeUpArgs,
} from "../../deploy/compose-args";
import {
  frameworkById,
  isFrameworkId,
  supportsFrameworkDetection,
} from "../../apps/framework-catalog";
import {
  detectRepoFramework,
  type RepoBuildHints,
} from "../../apps/framework-source";
import { normalizeBuildMethod } from "../../frameworks";
import { DEFAULT_ROLLBACK_KEEP, MAX_ROLLBACK_KEEP } from "../../types/app";
import { healthCheckToRow } from "../app-graph-rows/health-check";
import { requireAppCapability } from "../node-access";
import { listGithubInstallations } from "../github";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { loadAppGraph } from "../app-graph-load";
import { usesComposeStack } from "../../utils";
import {
  MAX_REPLICAS,
  replicasRefusal,
  scaleConflicts,
  validReplicas,
} from "../../deploy/replicas";
import { dropAppWebhook, syncAppWebhook } from "../git-connections";
import { publishAppChanged } from "../../graphql/pubsub";
import { cleanAppName } from "./create";
import { loadAppTraefikLabels } from "./traefik-labels";
import type { UploadArchive } from "../../types/app";
import type { HealthCheck } from "../../types/container";
import { stackReplicas } from "../../deploy/compose-stack/stand-in";
import { userError } from "../../i18n/user-error";

export async function updateAppOwned(
  id: string,
  teamId: string,
  set: Partial<typeof appsTable.$inferInsert>,
): Promise<void> {
  const updated = await getDb()
    .update(appsTable)
    .set(set)
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, teamId)))
    .returning({ id: appsTable.id });
  if (updated.length === 0) throw userError("apps.notFound");
}

export async function updateAppHealthCheck(
  id: string,
  input: HealthCheck | null,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();
  const [app] = await getDb()
    .select({ source: appsTable.source })
    .from(appsTable)
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)));
  if (!app) throw userError("apps.notFound");
  if (app.source === "compose") throw userError("apps.healthCheck.composeOwns");
  const issue = healthCheckIssue(input);
  if (issue) throw userError(`apps.healthCheck.${issue}`);
  await updateAppOwned(id, membership.teamId, {
    ...healthCheckToRow(input),
    pendingChangesAt: nowIso(),
    updatedAt: nowIso(),
  });
  await recordActivity(
    "app",
    activityText(input ? "apps.healthCheckOn" : "apps.healthCheckOff"),
    actor,
    id,
  );
}

export async function setAppRestartLoopGuard(
  id: string,
  enabled: boolean,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();
  const rows = await getDb()
    .update(appsTable)
    .set({ restartLoopGuard: enabled, updatedAt: nowIso() })
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)))
    .returning({ name: appsTable.name });
  if (rows.length === 0) throw userError("apps.notFound");
  await recordActivity(
    "app",
    activityText(enabled ? "apps.restartLoopOn" : "apps.restartLoopOff", {
      app: rows[0].name,
    }),
    actor,
    id,
  );
}

// The rule travels with a deploy, so a change reaches the server agent on the next one.
export async function setAppRestartWhenUnresponsive(
  id: string,
  enabled: boolean,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();
  const rows = await getDb()
    .update(appsTable)
    .set({
      restartWhenUnresponsive: enabled,
      pendingChangesAt: nowIso(),
      updatedAt: nowIso(),
    })
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)))
    .returning({ name: appsTable.name });
  if (rows.length === 0) throw userError("apps.notFound");
  await recordActivity(
    "app",
    activityText(
      enabled ? "apps.restartUnresponsiveOn" : "apps.restartUnresponsiveOff",
      { app: rows[0].name },
    ),
    actor,
    id,
  );
}

// Applies from the next deploy, which always starts every copy before it stops an old one.
export async function setAppReplicas(
  id: string,
  replicas: number,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();
  if (!validReplicas(replicas))
    throw userError("apps.replicas.range", { max: MAX_REPLICAS });
  const n = replicas;
  const app = await loadAppGraph(id);
  if (!app || app.teamId !== membership.teamId)
    throw userError("apps.notFound");
  if (usesComposeStack(app)) throw userError("apps.replicas.composeOwns");
  if (replicasRefusal(app, n)) throw userError("apps.replicas.keepsData");
  await getDb()
    .update(appsTable)
    .set({
      replicas: n,
      pendingChangesAt: nowIso(),
      updatedAt: nowIso(),
    })
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)));
  await recordActivity(
    "app",
    activityText("apps.replicas", { app: app.name, count: n }),
    actor,
    id,
  );
}

// Applies from the next deploy; the label is only rendered with more than one copy.
export async function setAppStickySessions(
  id: string,
  enabled: boolean,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();
  const app = await loadAppGraph(id);
  if (!app || app.teamId !== membership.teamId)
    throw userError("apps.notFound");
  // A stack says how many in its own YAML.
  const replicas = usesComposeStack(app)
    ? stackReplicas(app.compose)
    : app.replicas;
  if (enabled && replicas < 2) throw userError("apps.replicas.stickyNeedsMore");
  await getDb()
    .update(appsTable)
    .set({
      stickySessions: enabled,
      pendingChangesAt: nowIso(),
      updatedAt: nowIso(),
    })
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)));
  await recordActivity(
    "app",
    activityText(enabled ? "apps.stickyOn" : "apps.stickyOff", {
      app: app.name,
    }),
    actor,
    id,
  );
}

// Off deletes every saved picture of the app: off means none are kept.
export async function setAppScreenshots(
  id: string,
  enabled: boolean,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();
  const rows = await getDb()
    .update(appsTable)
    .set({ screenshotsEnabled: enabled, updatedAt: nowIso() })
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)))
    .returning({ name: appsTable.name });
  if (rows.length === 0) throw userError("apps.notFound");
  if (!enabled) {
    await getDb()
      .delete(deploymentScreenshots)
      .where(
        inArray(
          deploymentScreenshots.deploymentId,
          getDb()
            .select({ id: deploymentsTable.id })
            .from(deploymentsTable)
            .where(eq(deploymentsTable.appId, id)),
        ),
      );
    publishAppChanged(id);
  }
  await recordActivity(
    "app",
    activityText(enabled ? "apps.screenshotsOn" : "apps.screenshotsOff", {
      app: rows[0].name,
    }),
    actor,
    id,
  );
}

export async function setAppUpload(
  id: string,
  upload: UploadArchive,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();
  const before = await loadAppGraph(id);
  const ownLabels = await loadAppTraefikLabels(id);
  await updateAppOwned(id, membership.teamId, {
    source: "upload",
    // A stack the old source carried is re-read from the new archive on the next deploy.
    compose: null,
    hostReachBy: null,
    ...(ownLabels.length ? {} : { traefikLabelsBy: null }),
    uploadId: upload.id,
    uploadFilename: upload.filename,
    uploadPath: upload.path,
    uploadSize: upload.size,
    uploadUploadedAt: upload.uploadedAt,
    repoProvider: null,
    repoUrl: null,
    repoRepo: null,
    repoGithubId: null,
    repoBranch: null,
    repoInstallationId: null,
    repoConnectionId: null,
    repoTriggerType: null,
    repoWatchPaths: null,
    repoSubmodules: false,
    dockerImage: null,
    updatedAt: nowIso(),
  });
  await dropAppWebhook(before?.repo ?? null).catch(() => {});
  await recordActivity(
    "app",
    activityText("apps.uploaded", { file: upload.filename }),
    actor,
    id,
  );
}

export async function setAutoDeploy(id: string, value: boolean): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  await updateAppOwned(id, membership.teamId, {
    autoDeploy: value,
    updatedAt: nowIso(),
  });
  // A migrated copy lands without its webhook; switching pushes on is what adds it.
  if (value)
    await syncAppWebhook((await loadAppGraph(id))?.repo ?? null).catch(
      () => {},
    );
}

export async function renameApp(id: string, name: string): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();
  const clean = cleanAppName(name);
  await updateAppOwned(id, membership.teamId, {
    name: clean,
    updatedAt: nowIso(),
  });
  await recordActivity(
    "app",
    activityText("apps.renamed", { app: clean }),
    actor,
    id,
  );
}

export async function previewRepoFramework(input: {
  repo: string;
  url?: string | null;
  branch?: string | null;
  installationId?: string | null;
  buildMethod: string;
  rootDirectory?: string | null;
}): Promise<RepoBuildHints> {
  // Held in one folder or project is enough: the wizard opens there too.
  if (!(await hasCapabilityAnywhere("create_apps")))
    await requireCapability("create_apps");
  const raw = input.buildMethod.trim().toLowerCase();
  const method = raw === "auto" ? raw : normalizeBuildMethod(raw);
  if (!method || !supportsFrameworkDetection(method))
    return {
      framework: null,
      staticOutput: null,
      startCommand: null,
      buildCommand: null,
    };

  let installationId: string | null = null;
  if (input.installationId) {
    const installations = await listGithubInstallations();
    installationId =
      installations.find((i) => i.id === input.installationId)?.id ?? null;
  }

  return detectRepoFramework(
    {
      provider: "github",
      url: input.url?.trim() || `https://github.com/${input.repo.trim()}`,
      repo: input.repo.trim(),
      branch: input.branch?.trim() || "",
      installationId,
    },
    input.rootDirectory,
  );
}

export async function setAppFramework(
  id: string,
  framework: string | null,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();
  const value = framework?.trim() || null;
  if (value !== null && !isFrameworkId(value))
    throw userError("apps.frameworkUnknown", { value });
  const updated = await getDb()
    .update(appsTable)
    .set({ frameworkOverride: value, updatedAt: nowIso() })
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)))
    .returning({ id: appsTable.id });
  if (updated.length === 0) throw userError("apps.notFound");
  await recordActivity(
    "app",
    value
      ? activityText("apps.frameworkSet", {
          framework: frameworkById(value)?.name ?? value,
        })
      : activityText("apps.frameworkReset"),
    actor,
    id,
  );
  publishAppChanged(id);
}

export async function setAppComposeUpArgs(
  id: string,
  value: string | null,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();
  const raw = value?.trim() || null;
  if (raw) {
    const issue = composeUpArgsIssue(raw);
    if (issue) throw userError(`apps.composeArgs.${issue.id}`, issue);
    const [app] = await getDb()
      .select({ compose: appsTable.compose })
      .from(appsTable)
      .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)))
      .limit(1);
    if (scaleConflicts(app?.compose, raw).length > 0)
      throw userError("apps.replicas.keepsData");
  }
  const updated = await getDb()
    .update(appsTable)
    .set({
      composeUpArgs: raw ? parseComposeUpArgs(raw).join(" ") : null,
      pendingChangesAt: nowIso(),
      updatedAt: nowIso(),
    })
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)))
    .returning({ id: appsTable.id });
  if (updated.length === 0) throw userError("apps.notFound");
  await recordActivity(
    "app",
    raw
      ? activityText("apps.composeFlagsSet", {
          flags: parseComposeUpArgs(raw).join(" "),
        })
      : activityText("apps.composeFlagsCleared"),
    actor,
    id,
  );
  publishAppChanged(id);
}

export async function setAppRollbackKeep(
  id: string,
  count: number,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const actor = await actorName();

  const keep = Number.isFinite(count)
    ? Math.min(MAX_ROLLBACK_KEEP, Math.max(0, Math.trunc(count)))
    : DEFAULT_ROLLBACK_KEEP;
  const updated = await getDb()
    .update(appsTable)
    .set({ rollbackKeep: keep, updatedAt: nowIso() })
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)))
    .returning({ id: appsTable.id });
  if (updated.length === 0) throw userError("apps.notFound");
  await recordActivity(
    "app",
    keep === 0
      ? activityText("apps.rollbacksOff")
      : activityText("apps.rollbacksKept", { count: keep }),
    actor,
    id,
  );
  publishAppChanged(id);
}
