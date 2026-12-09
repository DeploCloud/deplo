import "server-only";

import { eq } from "drizzle-orm";

import { serverWildcardIp } from "../../data/servers/addresses";
import { getServerById } from "../../data/servers/roster";
import { teardownOrQueue } from "../../data/teardown-queue";
import { getDb } from "../../db/client";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import { nowIso } from "../../ids";
import type { App } from "../../types/app";
import { rehostWildcard } from "../domains";
import { previewSettings } from "./settings";
import { userError } from "../../i18n/user-error";

type Preview = typeof appPreviewsTable.$inferSelect;

/** The entry that removes a preview's stack from the server it is on, now or once that server answers. */
export function previewTeardown(
  p: Pick<Preview, "id" | "deployKey" | "prNumber">,
  app: Pick<App, "name" | "teamId">,
  serverId: string,
) {
  return {
    serverId,
    deployKey: p.deployKey,
    projectLabel: p.id,
    label: `the preview for pull request #${p.prNumber} of ${app.name}`,
    teamId: app.teamId,
  };
}

/**
 * Where this deploy of the preview runs: the server picked in its settings, else the App's server. A stack left on another server is removed and a generated address follows.
 */
export async function placePreview(
  previewId: string,
  app: App,
): Promise<{ serverId: string; host: string }> {
  // Read here, under the caller's lock: a deploy just before this one may have moved it.
  const [p] = await getDb()
    .select()
    .from(appPreviewsTable)
    .where(eq(appPreviewsTable.id, previewId))
    .limit(1);
  if (!p) throw userError("deployments.preview.notFound");
  const own = (await previewSettings(p.appId))?.serverId ?? null;
  const serverId = own ?? app.serverId;
  if (serverId === p.serverId) return { serverId, host: p.host };
  if (p.serverId && !p.tornDownAt)
    await teardownOrQueue(previewTeardown(p, app, p.serverId)).catch(
      () => false,
    );
  const ip = await serverWildcardIp(await getServerById(serverId));
  const host = ip ? rehostWildcard(p.host, ip) : p.host;
  await getDb()
    .update(appPreviewsTable)
    .set({ serverId, host, updatedAt: nowIso() })
    .where(eq(appPreviewsTable.id, p.id));
  return { serverId, host };
}
