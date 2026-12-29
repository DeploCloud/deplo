import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { loadAppGraph, loadDeployment } from "../../data/app-graph-load";
import { assertNotPausedForMove } from "../../data/deplo-move/source-guard";
import { finalizeDeploymentLogs } from "../../data/deployments/logs";
import { withKeyedLock } from "../../data/keyed-mutex";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { publishAppChanged } from "../../graphql/pubsub";
import { nowIso } from "../../ids";
import { waitForReturningLinks } from "../../infra/agent-link/registry";
import { servicesOf } from "../compose-lint/document";
import {
  composeHasHostBindMount,
  composeOwnVolumeKeys,
} from "../compose-lint/volumes";
import { appKeepsDataOnDisk, composeKeepsOneCopy } from "../replicas";
import { writableSourceBinds } from "./source-compose";
import type { App } from "../../types/app";
import { getServerById } from "../../data/servers/roster";
import { startStackOn, stopStackOn } from "../../data/volume-migration";
import { messageOf, usesComposeStack, usesPastedCompose } from "../../utils";
import { log } from "./deployment-state";

const rel = (p: string | null | undefined) =>
  (p ?? "").replace(/^(\.\/|\/)+/, "").replace(/\/+$/, "");

/** Data on its server's disk: a Volume, a Bind, a published port, or a File nothing but that disk holds. */
function keepsData(app: App): boolean {
  const written = new Set((app.mounts ?? []).map((m) => rel(m.filePath)));
  const compose = app.compose ?? "";
  if (
    appKeepsDataOnDisk(app) ||
    (app.volumes ?? []).some(
      (v) => v.type === "app" && !written.has(rel(v.projectPath)),
    ) ||
    composeOwnVolumeKeys(compose).length > 0 ||
    composeHasHostBindMount(compose)
  )
    return true;
  if (!usesComposeStack(app)) return false;
  if (composeKeepsOneCopy(app.compose)) return true;
  // A folder of the checkout a service writes to keeps that data on its server.
  return (
    !usesPastedCompose(app) &&
    writableSourceBinds(servicesOf(app.compose) ?? {}).length > 0
  );
}

/**
 * A move of an App that keeps data on its server stops it there before anything else, so nothing it writes after
 * the copy is lost. Returns what starts it there again when the deploy does not finish; one that keeps no data
 * keeps answering until the move is done.
 */
export async function stopBeforeMove(
  depId: string,
): Promise<(() => Promise<void>) | null> {
  const dep = await loadDeployment(depId);
  if (!dep || dep.previewId || dep.status !== "queued") return null;
  const app = await loadAppGraph(dep.appId);
  const from = app?.migrateFromServerId;
  if (!app || !from || from === (dep.serverId || app.serverId)) return null;
  if (!keepsData(app)) return null;
  const slug = dep.deployKey || app.slug;
  const where = (await getServerById(from))?.name ?? "its server";
  try {
    await stopStackOn(from, slug);
  } catch (e) {
    log(
      depId,
      "warn",
      `Could not stop ${app.name} on ${where} before the move (${messageOf(e)}).`,
    );
    return null;
  }
  log(
    depId,
    "info",
    `Stopped ${app.name} on ${where} before moving it: it keeps data there, so nothing it writes is lost.`,
  );
  return async () => {
    if ((await loadDeployment(depId))?.status === "ready") return;
    await (
      await suspension()
    ).unlessSuspended(app.teamId, app.id, () =>
      startAgainOn(depId, app, from, slug),
    );
  };
}

async function startAgainOn(
  depId: string,
  app: App,
  from: string,
  slug: string,
): Promise<void> {
  const where = (await getServerById(from))?.name ?? "its server";
  await startStackOn(from, slug)
    .then(() =>
      log(
        depId,
        "warn",
        `The move did not finish, so ${app.name} runs on ${where} again.`,
      ),
    )
    .catch((e) =>
      log(
        depId,
        "error",
        `The move did not finish and ${app.name} did not start again on ${where} (${messageOf(e)}).`,
      ),
    );
}

// Imported when it is needed: the suspension's own modules reach this one.
const suspension = () => import("../../data/team-lifecycle/suspension");

/** A restart cut the build of a move short: what `stopBeforeMove` stopped starts again where its data is. */
export async function startAfterCutBuild(depId: string): Promise<void> {
  const dep = await loadDeployment(depId);
  if (!dep || dep.previewId) return;
  const app = await loadAppGraph(dep.appId);
  const from = app?.migrateFromServerId;
  if (!app || !from || from === (dep.serverId || app.serverId)) return;
  if (!keepsData(app)) return;
  await waitForReturningLinks([from]);
  await (
    await suspension()
  ).unlessSuspended(app.teamId, app.id, () =>
    withKeyedLock(`app-lifecycle:${app.id}`, async () => {
      // A deploy started while its server was on its way back may have moved it by now.
      if ((await loadAppGraph(app.id))?.migrateFromServerId !== from) return;
      await startAgainOn(depId, app, from, dep.deployKey || app.slug);
    }),
  );
}

const cutStarts = () =>
  getDb()
    .select({
      id: appsTable.id,
      name: appsTable.name,
      slug: appsTable.slug,
      teamId: appsTable.teamId,
      serverId: appsTable.serverId,
      depId: appsTable.latestDeploymentId,
    })
    .from(appsTable)
    .where(
      and(
        eq(appsTable.status, "starting"),
        eq(appsTable.dataCopyError, ""),
        isNull(appsTable.migrateFromServerId),
      ),
    );

/** At startup: an App a restart left "starting", after its move or a Start by hand, is started. */
export async function finishCutStarts(): Promise<void> {
  await waitForReturningLinks((await cutStarts()).map((a) => a.serverId));
  for (const a of await cutStarts())
    try {
      await assertNotPausedForMove("app", a.id);
      const { stopLanded, unlessSuspended } = await suspension();
      await unlessSuspended(a.teamId, a.id, async () => {
        const { startAppStack } = await import("../../data/apps/lifecycle");
        await startAppStack(a.id, a.slug);
        await getDb()
          .update(appsTable)
          .set({ status: "active", updatedAt: nowIso() })
          .where(and(eq(appsTable.id, a.id), eq(appsTable.status, "starting")));
        publishAppChanged(a.id);
      });
      await stopLanded(a.teamId, a.id);
      if (!a.depId) continue;
      // Its DNS may still point at the server a move took it from.
      const { applyDomainEditsMadeDuringBuild } =
        await import("./domain-edits-during-build");
      await applyDomainEditsMadeDuringBuild(a.depId, a.id, []);
      await finalizeDeploymentLogs(a.depId);
    } catch (e) {
      console.warn(`[deplo] ${a.name} did not start after a restart:`, e);
    }
}
