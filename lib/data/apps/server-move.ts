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
import { messageOf } from "../../utils";
import { activityText } from "../../i18n/activity-text";

type Emit = (level: "info" | "warn" | "error", text: string) => void;

type MoveOutcome = "done" | "nothing" | "rolled-back" | "held";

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
  emit("info", `Copying ${app.name}'s data from ${fromName}…`);

  let names: string[];
  let hasStack: boolean;
  let includeFiles = appHasFilesDir(app);
  let leftBehind: string[];
  try {
    const old = await connectAgent(from);
    try {
      const stack = await old.readStack(slug);
      hasStack = stack.exists;
      const yaml = stack.exists ? stack.yaml : "";
      names = appMoveVolumeNames(app, yaml);
      assertSafeVolumeNames(slug, names);
      leftBehind = appMoveLeftBehind(app, yaml);
      if (!hasStack) {
        names = await presentVolumes(old, names);
        if (includeFiles)
          includeFiles = await filesDirHasContent(old, slug).catch(() => true);
      }
    } finally {
      old.close();
    }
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
  const saysLeft = (item: string) =>
    emit(
      "warn",
      `The ${item} is not copied by a move - it stays on ${fromName}. Recreate it on ${toName} if the app needs it.`,
    );
  for (const item of leftBehind) saysLeft(item);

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

  let newStopped = false;
  // Stopped before this deploy, or by an attempt a restart cut: a move that fails starts it again.
  const oldStopped = hasStack;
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
  if (hasStack) {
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

  const folders = hasStack ? appCheckoutFolders(app) : [];
  let foldersCarried = true;
  let moved: { missing: string[] };
  try {
    moved = await migrateWorkloadData(from, to, {
      volumeNames: names,
      filesSlug: includeFiles ? slug : undefined,
    });
    if (folders.length > 0)
      foldersCarried = await carryCheckoutData(app, from, to);
  } catch (e) {
    return rollback(
      app,
      { fromName, toName, error: e, oldStopped, newStopped },
      emit,
    );
  }
  if (moved.missing.length > 0)
    emit(
      "warn",
      `${moved.missing.join(", ")} was not on ${fromName}, so nothing was copied for it. ` +
        `Its volumes there are kept, in case the app was running with data under another name.`,
    );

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
  const to = app.serverId;
  let oldUp = true;
  if (ctx.oldStopped)
    oldUp = await startStackOn(from, app.slug).then(
      () => true,
      () => false,
    );
  await relocate(app, from, oldUp ? "active" : "error");
  await teardownOrQueue(strayEntry(app, to)).catch(() => {});
  publishAppChanged(app.id);
  emit(
    "error",
    `Failed to copy ${app.name}'s data to ${ctx.toName} (${messageOf(ctx.error)}). ` +
      `The move was rolled back - the app is still on ${ctx.fromName}` +
      (oldUp
        ? "."
        : `, but its stack did not restart there: press Start, or redeploy.`),
  );
  await recordActivity(
    "app",
    activityText("apps.moveFailed", {
      app: app.name,
      server: ctx.toName,
      from: ctx.fromName,
    }),
    "system",
    app.id,
  );
  return "rolled-back";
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
