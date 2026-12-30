import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { loadAppGraph, loadDeployment } from "../../data/app-graph-load";
import { assertNotPausedForMove } from "../../data/deplo-move/source-guard";
import { finalizeDeploymentLogs } from "../../data/deployments/logs";
import {
  copyBeforeDeploy,
  forgetCopiedAhead,
  undoMove,
} from "../../data/apps/server-move";
import { withKeyedLock } from "../../data/keyed-mutex";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { publishAppChanged } from "../../graphql/pubsub";
import { nowIso } from "../../ids";
import { AgentUnreachableError } from "../../infra/agent-client/errors";
import { waitForReturningLinks } from "../../infra/agent-link/registry";
import { cancelInterruptedDeploy } from "../agent-deploy-cancel";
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
import { failMove } from "./deploy-outcome";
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
  // A ./ folder a service writes to keeps that data on its server; a File Deplo writes at every deploy does not.
  return writableSourceBinds(servicesOf(app.compose) ?? {}).some(
    (b) => !(usesPastedCompose(app) && written.has(b.folder)),
  );
}

/**
 * Before the deploy of a move, its App's data goes to the new server, where it may not start without it. An App that
 * keeps data on its server is stopped there first, so nothing it writes after the copy is lost; one that keeps none
 * keeps answering until the move is done. Returns what ends the move after the deploy: one that did not finish puts
 * the App back on its old server.
 */
export async function stopBeforeMove(
  depId: string,
): Promise<(() => Promise<void>) | null> {
  const dep = await loadDeployment(depId);
  if (!dep || dep.previewId || dep.status !== "queued") return null;
  const app = await loadAppGraph(dep.appId);
  const from = app?.migrateFromServerId;
  const to = dep.serverId || app?.serverId;
  if (!app || !from || !to || from === to) return null;
  const slug = dep.deployKey || app.slug;
  const keeps = keepsData(app);
  let stopped = false;
  if (keeps) {
    const where = (await getServerById(from))?.name ?? "its server";
    try {
      await stopStackOn(from, slug);
      stopped = true;
      log(
        depId,
        "info",
        `Stopped ${app.name} on ${where} before moving it: it keeps data there, so nothing it writes is lost.`,
      );
    } catch (e) {
      log(
        depId,
        "warn",
        `Could not stop ${app.name} on ${where} before the move (${messageOf(e)}).`,
      );
      if (e instanceof AgentUnreachableError) return null;
    }
  }
  const copied = await copyBeforeDeploy(
    app.id,
    to,
    stopped || !keeps,
    (level, text) => log(depId, level, text),
  ).catch((e) => {
    log(depId, "warn", `data migration step failed: ${messageOf(e)}`);
    return true;
  });
  if (!copied) {
    // Put back already. The deploy finds its row settled and does nothing.
    await failMove(depId, app.id);
    return null;
  }
  const end = async () => {
    const status = (await loadDeployment(depId))?.status;
    if (status === "ready") return;
    // One that waits for GitHub, or that a restart takes up again, is still a move.
    const over = status === "error" || status === "canceled";
    if (!over && !stopped) return;
    await (
      await suspension()
    ).unlessSuspended(app.teamId, app.id, () =>
      withKeyedLock(`app-lifecycle:${app.id}`, () =>
        startAgainOn(depId, app, { from, to, slug, stopped, over }),
      ),
    );
    await finalizeDeploymentLogs(depId);
  };
  return () => end().finally(() => forgetCopiedAhead(app.id));
}

async function startAgainOn(
  depId: string,
  app: App,
  move: {
    from: string;
    to: string;
    slug: string;
    stopped: boolean;
    over: boolean;
  },
): Promise<void> {
  const { from, to, slug, stopped, over } = move;
  const where = (await getServerById(from))?.name ?? "its server";
  try {
    await startStackOn(from, slug);
  } catch (e) {
    if (stopped)
      log(
        depId,
        "error",
        `The move did not finish and ${app.name} did not start again on ${where} (${messageOf(e)}).`,
      );
    return;
  }
  const back = over && (await undoMove(app.id, from, to));
  if (back || stopped)
    log(
      depId,
      "warn",
      `The move did not finish, so ${app.name} ${back ? `is back on ${where}` : `runs on ${where} again`}.`,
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
  const to = dep.serverId || app?.serverId;
  if (!app || !from || !to || from === to) return;
  await waitForReturningLinks([from, to]);
  // Its server agent goes on alone, and would bring up there what is about to be removed.
  void cancelInterruptedDeploy(depId, [to]);
  await (
    await suspension()
  ).unlessSuspended(app.teamId, app.id, () =>
    withKeyedLock(`app-lifecycle:${app.id}`, async () => {
      // A deploy started while its server was on its way back may have moved it by now.
      if ((await loadAppGraph(app.id))?.migrateFromServerId !== from) return;
      await startAgainOn(depId, app, {
        from,
        to,
        slug: dep.deployKey || app.slug,
        stopped: keepsData(app),
        over: true,
      });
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
