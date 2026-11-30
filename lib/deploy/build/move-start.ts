import "server-only";

import { loadAppGraph, loadDeployment } from "../../data/app-graph-load";
import { keepsToOneServer } from "../../data/clusters/load-balancing";
import { getServerById } from "../../data/servers/roster";
import { startStackOn, stopStackOn } from "../../data/volume-migration";
import { messageOf } from "../../utils";
import { log } from "./deployment-state";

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
  if (!keepsToOneServer(app)) return null;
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
  };
}
