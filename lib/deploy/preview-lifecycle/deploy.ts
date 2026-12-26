import "server-only";

import { and, eq } from "drizzle-orm";

import { loadAppGraph } from "../../data/app-graph-load";
import { withKeyedLock } from "../../data/keyed-mutex";
import { getDb } from "../../db/client";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import { nowIso } from "../../ids";
import { publishAppChanged } from "../../graphql/pubsub";
import type { CertProvider } from "../../types/domain";
import { startDeployment } from "../build/deploy-start";
import { forkRefusal, refusalError } from "./fork-guard";
import { userError } from "../../i18n/user-error";
import { placePreview } from "./placement";
import { PREVIEW_MAX_ACTIVE_DEFAULT, previewSettings } from "./settings";
import { SLOTLESS, countOpenPreviews, evictToFit } from "./slots";

export async function deployPreviewRow(
  previewId: string,
  opts: {
    actor: string;
    actorProvider?: string | null;
    commitMessage?: string;
  },
): Promise<string | null> {
  const row = await getDb()
    .select()
    .from(appPreviewsTable)
    .where(eq(appPreviewsTable.id, previewId))
    .limit(1);
  const p = row[0];
  if (!p) return null;
  // A push can land between the approval and this read.
  if (p.isFork && p.approvedSha !== p.headSha)
    throw refusalError({ kind: "awaiting-approval" });
  const settings = await previewSettings(p.appId);
  const max = settings?.maxActive ?? PREVIEW_MAX_ACTIVE_DEFAULT;
  // Claim and queue under the lock eviction takes: a sibling's eviction wrote `queued` over `evicted`.
  return withKeyedLock(`preview-cap:${p.appId}`, async () => {
    const fresh = (
      await getDb()
        .select({
          status: appPreviewsTable.status,
          state: appPreviewsTable.state,
        })
        .from(appPreviewsTable)
        .where(eq(appPreviewsTable.id, previewId))
        .limit(1)
    )[0];
    if (!fresh || fresh.state !== "open") return null;
    if ((SLOTLESS as readonly string[]).includes(fresh.status)) {
      if ((await countOpenPreviews(p.appId)) >= max)
        await evictToFit(p.appId, max, max);
      await getDb()
        .update(appPreviewsTable)
        // No stack behind it, so a stopped build leaves the preview idle.
        .set({
          status: "queued",
          statusBeforeDeploy: null,
          updatedAt: nowIso(),
        })
        .where(eq(appPreviewsTable.id, previewId));
    }
    return startPreviewDeployment(p, opts);
  });
}

async function startPreviewDeployment(
  p: typeof appPreviewsTable.$inferSelect,
  opts: {
    actor: string;
    actorProvider?: string | null;
    commitMessage?: string;
  },
): Promise<string> {
  const previewId = p.id;
  try {
    if (p.isFork) {
      const refusal = await forkRefusal(p.appId);
      if (refusal) throw refusalError(refusal);
    }
    const app = await loadAppGraph(p.appId);
    if (!app) throw userError("apps.notFound");
    const placed = await placePreview(p.id, app);
    return await startDeployment(p.appId, {
      environment: "preview",
      creator: opts.actor,
      creatorProvider: opts.actorProvider,
      commitMessage:
        opts.commitMessage || p.prTitle || `Pull request #${p.prNumber}`,
      branch: p.headBranch,
      preview: {
        id: p.id,
        deployKey: p.deployKey,
        host: placed.host,
        certProvider: p.certProvider as CertProvider,
        prNumber: p.prNumber,
        headSha: p.headSha,
        serverId: placed.serverId,
      },
    });
  } catch (e) {
    await getDb()
      .update(appPreviewsTable)
      .set({ status: "error", updatedAt: nowIso() })
      .where(
        and(
          eq(appPreviewsTable.id, previewId),
          eq(appPreviewsTable.status, "queued"),
        ),
      );
    publishAppChanged(p.appId);
    throw e;
  }
}
