import "server-only";

import { and, eq, isNull, sql } from "drizzle-orm";

import { recordActivity } from "../../data/activity";
import { activityText } from "../../i18n/activity-text";
import { loadAppGraph } from "../../data/app-graph-load";
import { getServerById } from "../../data/servers/roster";
import { teardownOrQueue } from "../../data/teardown-queue";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import { nowIso } from "../../ids";
import { publishAppChanged } from "../../graphql/pubsub";
import { syncPreviewComment } from "../preview-comment";
import { rehostWildcard } from "../domains";
import { serverWildcardIp } from "../../data/servers/addresses";
import { mapLimit } from "../../utils";
import { hasStack } from "./slots";
import {
  cancelQueuedPreviewDeploys,
  stopPreview,
  teardownPreviewStack,
} from "./stack-teardown";

export type PreviewCloseReason =
  "merged" | "closed" | "idle" | "closedOnGithub" | "manual";

export async function closePreview(
  previewId: string,
  reason: PreviewCloseReason,
): Promise<boolean> {
  const rows = await getDb()
    .select()
    .from(appPreviewsTable)
    .where(eq(appPreviewsTable.id, previewId))
    .limit(1);
  const p = rows[0];
  if (!p) return true;
  const now = nowIso();
  await getDb()
    .update(appPreviewsTable)
    .set({
      state: "closed",
      status: "idle",
      closedAt: p.closedAt ?? now,
      updatedAt: now,
    })
    .where(eq(appPreviewsTable.id, previewId));
  await cancelQueuedPreviewDeploys(previewId);
  const gone = await teardownPreviewStack(p);
  publishAppChanged(p.appId);
  void syncPreviewComment(previewId, { kind: "destroyed" });
  const app = await loadAppGraph(p.appId);
  const pr = String(p.prNumber);
  await recordActivity(
    "deployment",
    gone
      ? app
        ? activityText("deploy.previewDestroyed", { pr, app: app.name, reason })
        : activityText("deploy.previewDestroyedOrphan", { pr, reason })
      : app
        ? activityText("deploy.previewUnreachable", { pr, app: app.name })
        : activityText("deploy.previewUnreachableOrphan", { pr }),
    "system",
    p.appId,
  );
  return gone;
}

export async function stopPreviewsForServerChange(
  appId: string,
  newServerId: string,
): Promise<number> {
  const rows = await getDb()
    .select({
      id: appPreviewsTable.id,
      deployKey: appPreviewsTable.deployKey,
      tornDownAt: appPreviewsTable.tornDownAt,
      status: appPreviewsTable.status,
      latestDeploymentId: appPreviewsTable.latestDeploymentId,
      serverId: appPreviewsTable.serverId,
      host: appPreviewsTable.host,
      url: appPreviewsTable.url,
    })
    .from(appPreviewsTable)
    .where(
      and(
        eq(appPreviewsTable.appId, appId),
        eq(appPreviewsTable.state, "open"),
      ),
    );
  const victims = rows.filter(hasStack);
  for (const v of victims) {
    await stopPreview(v, "evicted");
    void syncPreviewComment(v.id, { kind: "moved" });
  }
  const newIp = await serverWildcardIp(await getServerById(newServerId));
  for (const r of rows) {
    if (!newIp) break;
    const host = rehostWildcard(r.host, newIp);
    if (host === r.host) continue;
    await getDb()
      .update(appPreviewsTable)
      .set({
        host,
        url: r.url ? r.url.replace(r.host, host) : r.url,
        updatedAt: nowIso(),
      })
      .where(eq(appPreviewsTable.id, r.id));
  }
  if (victims.length > 0) publishAppChanged(appId);
  return victims.length;
}

// Must run before the app row goes: the FK cascade drops the only record these containers exist.
export async function destroyPreviewsForApp(appId: string): Promise<void> {
  const rows = await getDb()
    .select({
      id: appPreviewsTable.id,
      deployKey: appPreviewsTable.deployKey,
      prNumber: appPreviewsTable.prNumber,
      appName: appsTable.name,
      teamId: appsTable.teamId,
      serverId: sql<string>`coalesce(${appPreviewsTable.serverId}, ${appsTable.previewServerId}, ${appsTable.serverId})`,
    })
    .from(appPreviewsTable)
    .innerJoin(appsTable, eq(appsTable.id, appPreviewsTable.appId))
    .where(
      and(
        eq(appPreviewsTable.appId, appId),
        isNull(appPreviewsTable.tornDownAt),
      ),
    );
  // Close every row too, or a disabled app keeps listing live previews whose stack is gone.
  const now = nowIso();
  await getDb()
    .update(appPreviewsTable)
    .set({
      state: "closed",
      status: "idle",
      closedAt: sql`coalesce(${appPreviewsTable.closedAt}, ${now})`,
      updatedAt: now,
    })
    .where(
      and(
        eq(appPreviewsTable.appId, appId),
        eq(appPreviewsTable.state, "open"),
      ),
    );
  await mapLimit(rows, 4, async (r) => {
    await cancelQueuedPreviewDeploys(r.id);
    await syncPreviewComment(r.id, { kind: "destroyed" });
    const gone = await teardownOrQueue({
      serverId: r.serverId,
      deployKey: r.deployKey,
      projectLabel: r.id,
      label: `the preview for pull request #${r.prNumber} of ${r.appName}`,
      teamId: r.teamId,
    }).catch(() => false);
    if (gone)
      await getDb()
        .update(appPreviewsTable)
        .set({ tornDownAt: nowIso() })
        .where(eq(appPreviewsTable.id, r.id));
  });
}
