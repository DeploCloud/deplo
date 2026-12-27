import "server-only";

import { loadAppGraph, loadDeployment } from "../../data/app-graph-load";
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
    await startAgainOn(depId, app, from, slug);
  };
}

async function startAgainOn(
  depId: string,
  app: App,
  from: string,
  slug: string,
): Promise<void> {
  const where = (await getServerById(from))?.name ?? "its server";
  const { unlessSuspended } =
    await import("../../data/team-lifecycle/suspension");
  await unlessSuspended(app.teamId, app.id, () =>
    startStackOn(from, slug)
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
      ),
  );
}

/** A restart cut the build of a move short: what `stopBeforeMove` stopped starts again where its data is. */
export async function startAfterCutBuild(depId: string): Promise<void> {
  const dep = await loadDeployment(depId);
  if (!dep || dep.previewId) return;
  const app = await loadAppGraph(dep.appId);
  const from = app?.migrateFromServerId;
  if (!app || !from || from === (dep.serverId || app.serverId)) return;
  if (!keepsData(app)) return;
  await startAgainOn(depId, app, from, dep.deployKey || app.slug);
}
