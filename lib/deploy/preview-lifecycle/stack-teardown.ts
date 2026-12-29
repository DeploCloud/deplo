import "server-only";

import { and, eq, inArray, isNotNull, notInArray, or } from "drizzle-orm";

import {
  IN_PROGRESS,
  stopDeploymentRun,
} from "../../data/deployments/cancel-and-delete";
import { teardownApp } from "../../data/deployments/stack-actions";
import { getDb } from "../../db/client";
import {
  appPreviews as appPreviewsTable,
  deployments as deploymentsTable,
} from "../../db/schema/control-plane/deployments";
import { nowIso } from "../../ids";

export async function teardownPreviewStack(p: {
  id: string;
  deployKey: string;
  tornDownAt: string | null;
}): Promise<boolean> {
  if (p.tornDownAt) return true;
  const ok =
    !(await everBuilt(p.id)) ||
    (await teardownApp(p.deployKey, { removeVolumes: true }));
  if (ok) {
    await getDb()
      .update(appPreviewsTable)
      .set({ tornDownAt: nowIso(), updatedAt: nowIso() })
      .where(eq(appPreviewsTable.id, p.id));
  }
  return ok;
}

// A stopped build may have come up, and a deleted deployment leaves only the status it ended with.
async function everBuilt(previewId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ before: appPreviewsTable.statusBeforeDeploy })
    .from(appPreviewsTable)
    .where(eq(appPreviewsTable.id, previewId))
    .limit(1);
  if (row?.before === "active" || row?.before === "error") return true;
  const started = await getDb()
    .select({ id: deploymentsTable.id })
    .from(deploymentsTable)
    .where(
      and(
        eq(deploymentsTable.previewId, previewId),
        or(
          notInArray(deploymentsTable.status, ["queued", "canceled"]),
          isNotNull(deploymentsTable.startedAt),
        ),
      ),
    )
    .limit(1);
  return started.length > 0;
}

export async function cancelPreviewDeploys(previewId: string): Promise<void> {
  const running = await getDb()
    .select({ id: deploymentsTable.id, appId: deploymentsTable.appId })
    .from(deploymentsTable)
    .where(
      and(
        eq(deploymentsTable.previewId, previewId),
        inArray(deploymentsTable.status, IN_PROGRESS),
      ),
    );
  for (const d of running) await stopDeploymentRun(d.id, d.appId);
}

export async function stopPreview(
  p: { id: string; deployKey: string; tornDownAt: string | null },
  status: "evicted" | "blocked",
): Promise<boolean> {
  await getDb()
    .update(appPreviewsTable)
    .set({ status, updatedAt: nowIso() })
    .where(eq(appPreviewsTable.id, p.id));
  await cancelPreviewDeploys(p.id);
  return teardownPreviewStack(p);
}
