import "server-only";

import { and, eq } from "drizzle-orm";
import { actorName } from "../../auth/current-user";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  destroyPreviewsForApp,
  stopPreviewsForServerChange,
} from "../../deploy/preview-lifecycle/close";
import {
  forkPolicyOf,
  parseRequiredLabels,
  previewSettings,
} from "../../deploy/preview-lifecycle/settings";
import { isValidPreviewBaseDomain } from "../../deploy/domains";
import { nowIso } from "../../ids";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { loadAppGraph } from "../app-graph-load";
import { assertPreviewBaseNotAnotherTeams } from "../domains/hostname-claim";
import { canHostWorkloads, listServersForTeam } from "../servers/roster";
import { assertServerAccessibleTx } from "../servers/team-access";
import { assertServerChoiceAllowed } from "../team-lifecycle/ceiling";
import { requireAppCapability } from "../node-access";
import { userError } from "../../i18n/user-error";

export interface AppPreviewSettingsInput {
  enabled?: boolean;
  baseDomain?: string | null;
  maxActive?: number | null;
  ttlDays?: number | null;
  forkPolicy?: string | null;
  serverId?: string | null;
  https?: boolean;
  autoDeploy?: boolean;
  port?: number | null;
  buildDrafts?: boolean;
  comment?: boolean;
  requiredLabels?: string | null;
}

export async function writeAppPreviewSettings(
  appId: string,
  input: AppPreviewSettingsInput,
): Promise<void> {
  const { membership } = await requireAppCapability(appId, "manage_previews");
  const app = await loadAppGraph(appId);
  if (!app || app.teamId !== membership.teamId)
    throw userError("apps.notFound");
  const actor = await actorName();

  const patch: Partial<typeof appsTable.$inferInsert> = { updatedAt: nowIso() };
  if (input.enabled !== undefined) patch.previewEnabled = input.enabled;
  if (input.baseDomain !== undefined) {
    const clean = (input.baseDomain ?? "").trim().replace(/^\.+|\.+$/g, "");
    if (clean && !isValidPreviewBaseDomain(clean)) {
      throw userError("deployments.preview.baseDomainInvalid", {
        domain: clean,
      });
    }
    // A preview host never enters domains, so the cross-team guard there cannot see it. This is its twin.
    if (clean) await assertPreviewBaseNotAnotherTeams(clean, membership.teamId);
    patch.previewBaseDomain = clean || null;
  }
  if (input.maxActive !== undefined) {
    if (
      input.maxActive != null &&
      (input.maxActive < 1 || input.maxActive > 50)
    ) {
      throw userError("deployments.preview.limitRange");
    }
    patch.previewMaxActive = input.maxActive ?? null;
  }
  if (input.ttlDays !== undefined) {
    if (input.ttlDays != null && (input.ttlDays < 1 || input.ttlDays > 365)) {
      throw userError("deployments.preview.idleRange");
    }
    patch.previewTtlDays = input.ttlDays ?? null;
  }
  if (input.forkPolicy !== undefined) {
    patch.previewForkPolicy = input.forkPolicy
      ? forkPolicyOf(input.forkPolicy)
      : null;
  }
  if (input.https !== undefined) patch.previewHttps = Boolean(input.https);
  if (input.autoDeploy !== undefined) {
    patch.previewAutoDeploy = Boolean(input.autoDeploy);
  }
  if (input.buildDrafts !== undefined) {
    patch.previewBuildDrafts = Boolean(input.buildDrafts);
  }
  if (input.comment !== undefined)
    patch.previewComment = Boolean(input.comment);
  if (input.port !== undefined) {
    if (
      input.port != null &&
      input.port !== 0 &&
      (input.port < 1 || input.port > 65535)
    ) {
      throw userError("deployments.preview.portRange");
    }
    patch.previewPort = input.port ? input.port : null;
  }
  if (input.requiredLabels !== undefined) {
    const labels = parseRequiredLabels(input.requiredLabels);
    if (labels.length > 20) {
      throw userError("deployments.preview.labelsTooMany");
    }
    patch.previewRequiredLabels = labels.length ? labels.join("\n") : null;
  }
  // Last: it stops the running previews, so nothing after it may refuse the save.
  if (input.serverId !== undefined) {
    const wanted = (input.serverId ?? "").trim();
    if (wanted) {
      const usable = await listServersForTeam(membership.teamId);
      const picked = usable.find((s) => s.id === wanted);
      if (!picked) throw userError("deployments.preview.serverNotInTeam");
      if (!canHostWorkloads(picked))
        throw userError("deployments.preview.serverNoApps");
    }
    patch.previewServerId = wanted && wanted !== app.serverId ? wanted : null;
    const own = (await previewSettings(appId))?.serverId ?? null;
    const current = own ?? app.serverId;
    const next = patch.previewServerId ?? app.serverId;
    if (next !== current) {
      await assertServerChoiceAllowed(membership.teamId);
      await stopPreviewsForServerChange(appId, next);
    }
  }

  const rows = await getDb().transaction(async (tx) => {
    // The roster read above is not the gate: a revoke that landed since must win.
    if (patch.previewServerId)
      await assertServerAccessibleTx(
        tx,
        patch.previewServerId,
        membership.teamId,
      );
    return tx
      .update(appsTable)
      .set(patch)
      .where(
        and(eq(appsTable.id, appId), eq(appsTable.teamId, membership.teamId)),
      )
      .returning({ id: appsTable.id });
  });
  if (rows.length === 0) throw userError("apps.notFound");
  if (input.enabled === false) await destroyPreviewsForApp(appId);
  if (input.enabled !== undefined) {
    await recordActivity(
      "app",
      activityText(input.enabled ? "previews.enabled" : "previews.disabled", {
        app: app.name,
      }),
      actor,
      appId,
    );
  }
}
