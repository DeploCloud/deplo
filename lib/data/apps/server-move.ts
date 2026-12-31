import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { ipAssignments } from "../../db/schema/control-plane/network";
import { nowIso } from "../../ids";
import { publishAppChanged } from "../../graphql/pubsub";
import { connectAgent } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { AgentUnreachableError } from "../../infra/agent-client/errors";
import { VOLUME_USAGE_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { wildcardEmbeddedIp, rehostWildcard } from "../../deploy/domains";
import { serverWildcardIp } from "../servers/addresses";
import { stopPreviewsForServerChange } from "../../deploy/preview-lifecycle/close";
import type { App } from "../../types/app";
import { recordActivity } from "../activity";
import { carryCheckoutData } from "./stack-release";
import { loadAppGraph, loadDomainsForApp } from "../app-graph-load";
import { clearDataCopyError, markDataCopyFailed } from "../data-copy";
import { renameRehosted } from "../domains/rehost";
import { repointRedirects } from "../domains/www-pairing";
import { withKeyedLock } from "../keyed-mutex";
import {
  appCheckoutFolders,
  appHasFilesDir,
  appMoveLeftBehind,
  appMoveVolumeNames,
  appOwnVolumeNames,
  assertSafeVolumeNames,
} from "../backups/project-descriptor";
import { stopWaiting } from "../ip-pool/binding";
import { heldByTeamOn, waitFor } from "../ip-pool/foreign";
import { getServerById } from "../servers/roster";
import {
  dropTeardown,
  enqueueTeardowns,
  teardownOrQueue,
  type TeardownEntry,
} from "../teardown-queue";
import {
  destroyStackOn,
  filesDirHasContent,
  migrateWorkloadData,
  startStackOn,
  stopStackOn,
} from "../volume-migration";
import { messageOf, usesComposeStack } from "../../utils";
import { activityText } from "../../i18n/activity-text";

type Emit = (level: "info" | "warn" | "error", text: string) => void;

type MoveOutcome = "done" | "nothing" | "rolled-back" | "held";

/** What a move takes along: `asked` are the volumes the App has, `names` those its old server holds. */
interface Cargo {
  hasStack: boolean;
  asked: string[];
  names: string[];
  includeFiles: boolean;
  leftBehind: string[];
}

/** By App: what its running deploy found already copied. Lost with a restart, and then the data is copied again. */
const copiedAhead = new Map<
  string,
  Cargo & { from: string; to: string; missing: string[] }
>();

export const forgetCopiedAhead = (appId: string) => copiedAhead.delete(appId);

export async function completePendingAppMigration(
  appId: string,
  deployedOn: string,
  emit: Emit,
): Promise<MoveOutcome> {
  return withKeyedLock(`app-lifecycle:${appId}`, () =>
    runMigration(appId, deployedOn, emit),
  );
}

const isUnreachable = (e: unknown): boolean =>
  e instanceof AgentUnreachableError ||
  (e as { name?: string } | null)?.name === "AgentUnreachableError";

async function serverName(id: string): Promise<string> {
  return (await getServerById(id))?.name ?? id;
}

async function presentVolumes(
  agent: AgentConnection,
  names: string[],
): Promise<string[]> {
  if (names.length === 0) return names;
  try {
    const hello = await agent.hello();
    if (!hello.capabilities?.includes(VOLUME_USAGE_CAPABILITY)) return names;
    const usage = await agent.volumeUsage(names);
    return names.filter((n) => usage.has(n));
  } catch {
    return names;
  }
}

async function cargoOf(app: App, from: string): Promise<Cargo> {
  const old = await connectAgent(from);
  try {
    const { exists: hasStack, yaml: stored } = await old.readStack(app.slug);
    const yaml = hasStack ? stored : "";
    const asked = appMoveVolumeNames(app, yaml);
    assertSafeVolumeNames(app.slug, asked);
    let includeFiles = appHasFilesDir(app);
    if (!hasStack && includeFiles)
      includeFiles = await filesDirHasContent(old, app.slug).catch(() => true);
    return {
      hasStack,
      asked,
      names: hasStack ? asked : await presentVolumes(old, asked),
      includeFiles,
      leftBehind: appMoveLeftBehind(app, yaml),
    };
  } finally {
    old.close();
  }
}

function sayLeft(
  item: string,
  names: { fromName: string; toName: string },
  emit: Emit,
): void {
  emit(
    "warn",
    `The ${item} is not copied by a move - it stays on ${names.fromName}. Recreate it on ${names.toName} if the app needs it.`,
  );
}

/**
 * Puts the App's data on its new server before its deploy, since an App may not start without it. `still` says
 * nothing writes to that data meanwhile. False when the copy failed and the move was rolled back; a copy that has
 * to wait is left to the end of the deploy.
 */
export async function copyBeforeDeploy(
  appId: string,
  to: string,
  still: boolean,
  emit: Emit,
): Promise<boolean> {
  return withKeyedLock(`app-lifecycle:${appId}`, async () => {
    const app = await loadAppGraph(appId);
    const from = app?.migrateFromServerId;
    if (!app || !from || from === to || app.serverId !== to) return true;
    const [fromName, toName] = await Promise.all([
      serverName(from),
      serverName(to),
    ]);
    let oldStopped = true;
    try {
      const cargo = await cargoOf(app, from);
      oldStopped = cargo.hasStack;
      if (cargo.hasStack && !still) return true;
      if (cargo.names.length === 0 && !cargo.includeFiles) return true;
      emit("info", `Copying ${app.name}'s data from ${fromName}…`);
      for (const item of cargo.leftBehind)
        sayLeft(item, { fromName, toName }, emit);
      const { missing } = await migrateWorkloadData(from, to, {
        volumeNames: cargo.names,
        filesSlug: cargo.includeFiles ? app.slug : undefined,
      });
      sayMissing(missing, fromName, emit);
      copiedAhead.set(appId, { ...cargo, from, to, missing });
      return true;
    } catch (error) {
      // The deploy goes on, and its end holds the move until the old server answers.
      if (isUnreachable(error)) return true;
      await rollback(
        app,
        { fromName, toName, error, oldStopped, newStopped: false },
        emit,
      );
      return false;
    }
  });
}

function sayMissing(missing: string[], fromName: string, emit: Emit): void {
  if (missing.length > 0)
    emit(
      "warn",
      `${missing.join(", ")} was not on ${fromName}, so nothing was copied for it. ` +
        `Its volumes there are kept, in case the app was running with data under another name.`,
    );
}

/** The copy made before this deploy, unless the App got a volume since that is not in it. */
function aheadFor(app: App, from: string, to: string) {
  const ahead = copiedAhead.get(app.id);
  if (!ahead || ahead.from !== from || ahead.to !== to) return null;
  const now = usesComposeStack(app) ? [] : appMoveVolumeNames(app, "");
  return now.every((n) => ahead.asked.includes(n)) ? ahead : null;
}

async function runMigration(
  appId: string,
  deployedOn: string,
  emit: Emit,
): Promise<MoveOutcome> {
  const app = await loadAppGraph(appId);
  const from = app?.migrateFromServerId;
  if (!app || !from) return "nothing";
  const to = app.serverId;
  const slug = app.slug;

  if (from === to) {
    await clearMarker(appId);
    return "nothing";
  }
  if (deployedOn !== to) {
    const [here, there] = await Promise.all([
      serverName(deployedOn),
      serverName(to),
    ]);
    // A build that finished on the old server: its volumes are what the next deploy copies.
    if (deployedOn === from) {
      emit(
        "warn",
        `This deploy ran on ${here}, but the app has since been moved to ${there}. ` +
          `The next deploy on ${there} copies its data from ${here}.`,
      );
      return "nothing";
    }
    emit(
      "warn",
      `This deploy ran on ${here}, but the app has since been moved to ${there}. ` +
        `The stack on ${here} is being removed; the next deploy on ${there} completes the move.`,
    );
    await teardownOrQueue(strayEntry(app, deployedOn)).catch(() => {});
    return "nothing";
  }

  const [fromName, toName] = await Promise.all([
    serverName(from),
    serverName(to),
  ]);
  const ahead = aheadFor(app, from, to);
  if (!ahead) emit("info", `Copying ${app.name}'s data from ${fromName}…`);

  let cargo: Cargo;
  try {
    cargo = ahead ?? (await cargoOf(app, from));
  } catch (e) {
    return isUnreachable(e)
      ? hold(app, { fromName, toName, error: e, newStopped: false }, emit)
      : rollback(
          app,
          // The deploy, or an attempt a restart cut, stopped it there already.
          { fromName, toName, error: e, oldStopped: true, newStopped: false },
          emit,
        );
  }
  const { hasStack, names, includeFiles } = cargo;
  const saysLeft = (item: string) => sayLeft(item, { fromName, toName }, emit);
  if (!ahead) for (const item of cargo.leftBehind) saysLeft(item);

  if (names.length === 0 && !includeFiles) {
    const gone =
      !hasStack ||
      (await destroyStackOn(from, slug, false).then(
        () => true,
        () => false,
      ));
    await clearMarker(appId);
    if (gone) await stopWaiting("app", appId, eq(ipAssignments.serverId, from));
    else await holdAddressesOn(app, from);
    emit(
      "info",
      hasStack
        ? `No persistent data to copy; the stack on ${fromName} was stopped and removed (its volumes, if any, were left in place).`
        : `Nothing of ${app.name} was on ${fromName}, so there was nothing to copy.`,
    );
    return "nothing";
  }

  const folders = hasStack ? appCheckoutFolders(app) : [];
  // Copied before the deploy, the data is what the new stack runs on: only folders of its checkout are still to come.
  const settled = ahead !== null && folders.length === 0;
  let newStopped = false;
  // Stopped before this deploy, or by an attempt a restart cut: a move that fails starts it again.
  const oldStopped = hasStack;
  if (!settled)
    try {
      await stopStackOn(to, slug);
      newStopped = true;
    } catch (e) {
      return rollback(
        app,
        { fromName, toName, error: e, oldStopped, newStopped },
        emit,
      );
    }
  if (hasStack && !settled) {
    try {
      await stopStackOn(from, slug);
    } catch (e) {
      return isUnreachable(e)
        ? hold(app, { fromName, toName, error: e, newStopped }, emit)
        : rollback(
            app,
            { fromName, toName, error: e, oldStopped, newStopped },
            emit,
          );
    }
  }

  let foldersCarried = true;
  let moved: { missing: string[] };
  try {
    moved =
      ahead ??
      (await migrateWorkloadData(from, to, {
        volumeNames: names,
        filesSlug: includeFiles ? slug : undefined,
      }));
    if (folders.length > 0)
      foldersCarried = await carryCheckoutData(app, from, to);
  } catch (e) {
    return rollback(
      app,
      { fromName, toName, error: e, oldStopped, newStopped },
      emit,
    );
  }
  if (!ahead) sayMissing(moved.missing, fromName, emit);

  const now = await loadAppGraph(appId);
  if (now?.serverId !== to || now?.migrateFromServerId !== from) {
    if (oldStopped && now) await startStackOn(from, slug).catch(() => {});
    await teardownOrQueue(strayEntry(app, to)).catch(() => {});
    emit(
      "warn",
      `${app.name} was moved again while its data was copying, so the data on ${fromName} is kept.`,
    );
    return "nothing";
  }

  // The data is whole on the new server from here on: a restart starts it there, and never copies the old over it.
  await handOver(
    appId,
    foldersCarried &&
      moved.missing.length === 0 &&
      (hasStack || names.length > 0)
      ? strayEntry(app, from, names)
      : null,
  );
  let newUp = true;
  if (!settled)
    try {
      await startStackOn(to, slug);
    } catch (e) {
      newUp = false;
      emit(
        "warn",
        `Data copied, but the stack did not start on ${toName} (${messageOf(e)}). Redeploy to bring it up.`,
      );
    }

  await started(appId);
  let teardownNote = "";
  if (!foldersCarried) {
    // Removing the stack would remove its copy of the source, and the data in it.
    for (const f of folders) saysLeft(`folder ./${f} of the app's source`);
    teardownNote = ` Its old stack is kept on ${fromName}, stopped, with those folders.`;
    await holdAddressesOn(app, from);
  } else if (moved.missing.length > 0) {
    await destroyStackOn(from, slug, false).catch(async (e) => {
      teardownNote = ` The stack on ${fromName} could not be stopped (${messageOf(e)}).`;
      await holdAddressesOn(app, from);
    });
  } else if (hasStack || names.length > 0) {
    const gone = await teardownOrQueue(strayEntry(app, from, names)).catch(
      () => false,
    );
    if (!gone)
      teardownNote = ` ${fromName} did not answer; Deplo keeps retrying the teardown there.`;
  }

  if (!teardownNote)
    await stopWaiting("app", appId, eq(ipAssignments.serverId, from));
  await clearDataCopyError({ kind: "app", id: appId });
  emit(
    teardownNote || !newUp ? "warn" : "info",
    `${app.name}'s data is on ${toName}.` + teardownNote,
  );
  await recordActivity(
    "app",
    activityText("apps.dataMoved", {
      app: app.name,
      from: fromName,
      server: toName,
    }),
    "system",
    appId,
  );
  return "done";
}

/** A stack the move could not remove, and nothing retries: the team's addresses there wait for it. */
async function holdAddressesOn(app: App, serverId: string): Promise<void> {
  await waitFor("app", app.id, await heldByTeamOn(app.teamId, [serverId]));
}

function strayEntry(app: App, serverId: string, reclaim?: string[]) {
  return {
    serverId,
    deployKey: app.slug,
    projectLabel: app.id,
    label: app.name,
    teamId: app.teamId,
    reclaimVolumes: reclaim ?? appOwnVolumeNames(app),
  };
}

async function rollback(
  app: App,
  ctx: {
    fromName: string;
    toName: string;
    error: unknown;
    oldStopped: boolean;
    newStopped: boolean;
  },
  emit: Emit,
): Promise<MoveOutcome> {
  const from = app.migrateFromServerId!;
  let oldUp = true;
  if (ctx.oldStopped)
    oldUp = await startStackOn(from, app.slug).then(
      () => true,
      () => false,
    );
  await putBack(app, from, oldUp ? "active" : "error");
  emit(
    "error",
    `Failed to copy ${app.name}'s data to ${ctx.toName} (${messageOf(ctx.error)}). ` +
      `The move was rolled back - the app is still on ${ctx.fromName}` +
      (oldUp
        ? "."
        : `, but its stack did not restart there: press Start, or redeploy.`),
  );
  return "rolled-back";
}

/** The App is its old server's again, and what the move put on the new one goes. */
async function putBack(
  app: App,
  from: string,
  status: "active" | "error",
): Promise<void> {
  const to = app.serverId;
  const copied = copiedAhead.get(app.id)?.names ?? [];
  copiedAhead.delete(app.id);
  await relocate(app, from, status);
  await teardownOrQueue(
    strayEntry(app, to, [...new Set([...appOwnVolumeNames(app), ...copied])]),
  ).catch(() => {});
  publishAppChanged(app.id);
  const [fromName, toName] = await Promise.all([
    serverName(from),
    serverName(to),
  ]);
  await recordActivity(
    "app",
    activityText("apps.moveFailed", {
      app: app.name,
      server: toName,
      from: fromName,
    }),
    "system",
    app.id,
  );
}

/**
 * A move whose deploy failed ends where it began. The App runs on `from` already. False when there is no such move
 * any more: it was sent elsewhere meanwhile, or put back. Called holding the App's lifecycle lock.
 */
export async function undoMove(
  appId: string,
  from: string,
  to: string,
): Promise<boolean> {
  const app = await loadAppGraph(appId);
  if (!app || app.serverId !== to || app.migrateFromServerId !== from)
    return false;
  await putBack(app, from, "active");
  return true;
}

async function hold(
  app: App,
  ctx: {
    fromName: string;
    toName: string;
    error: unknown;
    newStopped: boolean;
  },
  emit: Emit,
): Promise<MoveOutcome> {
  if (!ctx.newStopped)
    await stopStackOn(app.serverId, app.slug).catch(() => {});
  await markDataCopyFailed(
    { kind: "app", id: app.id },
    `${ctx.fromName} could not be reached to copy it: ${messageOf(ctx.error)}`,
  );
  await getDb()
    .update(appsTable)
    .set({ status: "error", updatedAt: nowIso() })
    .where(eq(appsTable.id, app.id));
  publishAppChanged(app.id);
  emit(
    "error",
    `${ctx.fromName} could not be reached (${messageOf(ctx.error)}), so ${app.name}'s data was not copied. ` +
      `The app is kept stopped on ${ctx.toName}: redeploy once ${ctx.fromName} is back to copy it, ` +
      `or choose "Deploy anyway" on the app page to start without it.`,
  );
  return "held";
}

async function relocate(
  app: App,
  serverId: string,
  status: "active" | "error",
): Promise<void> {
  await dropTeardown(serverId, app.slug);
  const [leaving, arriving] = await Promise.all([
    getServerById(app.serverId),
    getServerById(serverId),
  ]);
  const [oldIp, newIp] = await Promise.all([
    serverWildcardIp(leaving),
    serverWildcardIp(arriving),
  ]);
  const rehost = (host: string) =>
    newIp && wildcardEmbeddedIp(host) === oldIp
      ? rehostWildcard(host, newIp)
      : host;
  const renamed: [from: string, to: string][] = [];
  await getDb().transaction(async (tx) => {
    await tx
      .update(appsTable)
      .set({
        serverId,
        buildServerId:
          app.buildServerId === app.serverId ? serverId : app.buildServerId,
        migrateFromServerId: null,
        // A hold of this move: the data it waited for is on this server.
        dataCopyError: "",
        status,
        productionUrl: app.productionUrl
          ? app.productionUrl.replace(
              /^(https?:\/\/)([^/]+)/,
              (_m, scheme: string, host: string) => scheme + rehost(host),
            )
          : app.productionUrl,
        updatedAt: nowIso(),
      })
      .where(eq(appsTable.id, app.id));
    if (newIp === oldIp) return;
    for (const dom of await loadDomainsForApp(app.id, tx)) {
      const name = rehost(dom.name);
      if (name !== dom.name && (await renameRehosted(dom.id, name, tx)))
        renamed.push([dom.name, name]);
    }
  });
  for (const [from, to] of renamed)
    await repointRedirects(app.id, from, to, app.teamId);
  const [row] = await getDb()
    .select({ previewServerId: appsTable.previewServerId })
    .from(appsTable)
    .where(eq(appsTable.id, app.id));
  if (row && !row.previewServerId)
    await stopPreviewsForServerChange(app.id, serverId).catch(() => {});
}

/** The move is over but for its start, which the next boot does when it still reads "starting", and the old stack's removal. */
async function handOver(
  appId: string,
  old: TeardownEntry | null,
): Promise<void> {
  await getDb().transaction(async (tx) => {
    await tx
      .update(appsTable)
      .set({
        migrateFromServerId: null,
        status: sql`case when ${appsTable.status} = 'active' then 'starting' else ${appsTable.status} end`,
        updatedAt: nowIso(),
      })
      .where(eq(appsTable.id, appId));
    if (old) await enqueueTeardowns([old], tx);
  });
  publishAppChanged(appId);
}

async function started(appId: string): Promise<void> {
  await getDb()
    .update(appsTable)
    .set({ status: "active", updatedAt: nowIso() })
    .where(and(eq(appsTable.id, appId), eq(appsTable.status, "starting")));
  publishAppChanged(appId);
}

async function clearMarker(appId: string): Promise<void> {
  await getDb()
    .update(appsTable)
    .set({ migrateFromServerId: null })
    .where(eq(appsTable.id, appId));
}
