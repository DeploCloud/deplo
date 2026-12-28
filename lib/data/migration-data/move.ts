import "server-only";

import { errorMessage } from "../../utils";
import { blocker, noteText, type Note } from "../../migration/note";
import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { nowIso } from "../../ids";
import { getCurrentUser } from "../../auth/current-user";
import {
  canMountHostVolumes,
  isInstanceAdmin,
  reachesWholeTeam,
  requireCapability,
} from "../../membership";
import { publishDatabaseChanged } from "../../graphql/pubsub";

import { sourceClient, StopAcceptedError } from "../../migration/source";
import { PanelUnreachableError } from "../../migration/transport";
import { withPanel } from "../../migration/map/source-platform";
import {
  isDataHostPath,
  normalizePath,
} from "../../migration/map/volume-discovery";
import {
  pairHostMounts,
  pairVolumes,
} from "../../migration/map/volume-pairing";

import { requireAppCapability } from "../node-access";
import { isCopyAborted, stopStackOn, type OnBytes } from "../volume-migration";
import { recordActivity } from "../activity";
import {
  clearDataCopyError,
  dataAlreadyCopiedInto,
  markDataCopyFailed,
  markDataCopyStarted,
} from "../data-copy";
import { runAsMigration } from "../migration-guard";
import {
  assertImportGate,
  credentialFor,
  type ConnectInput,
} from "../migration-import/gates";
import {
  Report,
  appendRunItem,
  ownRun,
  refreshCounts,
} from "../migration-import/run-report";

import { bindsCopyFreely, unfilledStackBinds } from "./copy-notes";
import {
  copyBindMounts,
  copyPairedVolumes,
  newCopyTally,
  type CopyContext,
  type CopyTally,
} from "./copy-pass";
import { startAndVerifyDatabase, waitForProvision } from "./database-verify";
import { hostPathOwners } from "./host-path-clashes";
import { landedFor, runTargets, type Landed } from "./landed-targets";
import { restoreDumpInto } from "./live-copy";
import {
  forgetSourceStopped,
  recordSourceStopped,
  sourceStoppedByRun,
} from "./source-cutover";
import { sourceDataHost } from "./source-data-host";
import { sourceServices, type SourceService } from "./source-services";
import { userError } from "../../i18n/user-error";
import { assertTeamWritable } from "../team-lifecycle/bounds";
import { activityText, namedTarget } from "../../i18n/activity-text";

export interface MoveInput extends ConnectInput {
  runId: string;
  sourceKind: string;
  sourceId: string;
  onBytes?: OnBytes;
  // Copy without stopping the source; the switch-over is left to the user.
  liveCopy?: boolean;
}

export interface DataMoveResult {
  moved: number;
  failed: number;
  notes: string[];
  sourceGone: boolean;
}

class TargetWouldNotStop extends Error {
  constructor(cause: unknown) {
    super("the destination would not stop", { cause });
  }
}

const inFlightCopies = new Map<string, AbortController>();

export function abortRunCopy(runId: string): void {
  inFlightCopies.get(runId)?.abort();
}

async function recordStoppedForCopy(
  landed: Landed,
  teamId: string,
): Promise<void> {
  if (landed.targetKind === "database") {
    await getDb()
      .update(databasesTable)
      .set({ status: "stopped" })
      .where(
        and(
          eq(databasesTable.id, landed.targetId),
          eq(databasesTable.teamId, teamId),
        ),
      );
    publishDatabaseChanged(landed.targetId);
    return;
  }
  await getDb()
    .update(appsTable)
    .set({ status: "idle", updatedAt: nowIso() })
    .where(
      and(eq(appsTable.id, landed.targetId), eq(appsTable.teamId, teamId)),
    );
}

// An app that never ran here has no stack to stop, so nothing can be writing to it.
async function neverDeployedHere(
  landed: Landed,
  teamId: string,
): Promise<boolean> {
  if (landed.targetKind !== "app") return false;
  const [row] = await getDb()
    .select({
      status: appsTable.status,
      latestDeploymentId: appsTable.latestDeploymentId,
    })
    .from(appsTable)
    .where(
      and(eq(appsTable.id, landed.targetId), eq(appsTable.teamId, teamId)),
    );
  return row?.status === "idle" && row.latestDeploymentId == null;
}

function refusalFor(base: {
  runId: string;
  teamId: string;
  panel: string;
  path: string;
  sourceKind: string;
  svc: SourceService;
  landed: Landed;
  notes: Note[];
  saidHere: (text: string) => string;
}) {
  return async (r: {
    message: string;
    reason: string;
    note?: string;
    sourceGone?: boolean;
  }): Promise<DataMoveResult> => {
    await appendRunItem(base.runId, base.panel, {
      path: base.path,
      sourceKind: base.sourceKind,
      sourceName: base.svc.name,
      sourceId: base.svc.id,
      outcome: "failed",
      targetKind: base.landed.targetKind,
      targetId: base.landed.targetId,
      message: r.message,
    });
    await markDataCopyFailed(
      { kind: base.landed.targetKind, id: base.landed.targetId },
      r.reason,
      { unlessCopiedIn: base.runId },
    );
    await refreshCounts(base.runId, base.teamId);
    return {
      moved: 0,
      failed: 1,
      notes: (r.note ? [...base.notes, r.note] : base.notes).map((n) =>
        base.saidHere(noteText(n)),
      ),
      sourceGone: r.sourceGone ?? false,
    };
  };
}

export async function moveMigrationServiceData(
  input: MoveInput,
): Promise<DataMoveResult> {
  return runAsMigration(() => runMoveMigrationServiceData(input));
}

async function runMoveMigrationServiceData(
  input: MoveInput,
): Promise<DataMoveResult> {
  const { teamId } = await assertImportGate();
  await assertTeamWritable(teamId);
  const c = await credentialFor(input);
  const panel = sourceClient(c).displayName;
  const saidHere = (text: string) => withPanel(text, panel);
  if (!(await ownRun(input.runId, teamId, c.baseUrl)))
    throw userError("migrations.runNotInTeam");

  const svc = (await sourceServices(c, [input.sourceId])).find(
    (s) => s.kind === input.sourceKind && s.id === input.sourceId,
  );
  if (!svc) {
    const stumbled = await sourceClient(c)
      .getService(input.sourceKind, input.sourceId)
      .catch(() => null);
    throw stumbled
      ? userError("migrations.panelSilent", {
          panel,
          service: stumbled.appName?.trim() || input.sourceId,
        })
      : userError("migrations.serviceGone", { panel });
  }

  const target = (await runTargets(input.runId)).get(svc.id);
  const landed = target ? await landedFor(teamId, target) : null;
  const path = `${svc.projectName} / ${svc.environmentName} / ${svc.name}`;
  if (!landed)
    throw userError("migrations.nothingLanded", { service: svc.name });

  if (landed.targetKind === "app") {
    await requireAppCapability(landed.targetId, "restore_backups");
    await assertTeamWritable(teamId, landed.targetId);
  } else {
    if (!(await reachesWholeTeam())) throw userError("notFound");
    await requireCapability("restore_backups");
  }

  const host = await sourceDataHost(c, teamId, svc);

  const state = await sourceClient(c).serviceRuntime(svc);
  const paired = pairVolumes(state.volumes, landed.volumes, {
    singleData: landed.targetKind === "database",
  });
  const notes: Note[] = [...state.notes, ...paired.notes];
  const refuse = refusalFor({
    runId: input.runId,
    teamId,
    panel,
    path,
    sourceKind: input.sourceKind,
    svc,
    landed,
    notes,
    saidHere,
  });

  // A pass cut short left it stopped: it reads as stopped now, and is still owed a start if nothing comes across.
  const stoppedBefore = await sourceStoppedByRun(input.runId, input.sourceId);
  let stoppedThere =
    stoppedBefore &&
    !(await dataAlreadyCopiedInto(input.runId, landed.targetId));
  // Running, or the panel would not say: neither is safe to read, and both are owed their start back.
  const mayRun = state.running || state.runningUnknown === true;
  const owedStart = mayRun || stoppedThere;
  const ranBefore = mayRun || stoppedBefore;
  const startAgainThere = async (): Promise<string> => {
    try {
      await sourceClient(c).startService(input.sourceKind, input.sourceId);
      await forgetSourceStopped(input.runId, input.sourceId);
      stoppedThere = false;
      return `${svc.name} was started again on {panel}, since none of its data came across.`;
    } catch (e) {
      return `${svc.name} is still stopped on {panel} (${e instanceof Error ? e.message : "it would not start"}). Start it there yourself until the copy succeeds.`;
    }
  };
  // Past a stop the source is down: every way out has to start it again.
  const startIfStopped = async () =>
    stoppedThere && owedStart ? ` ${await startAgainThere()}` : "";

  const binds = pairHostMounts(state.hostMounts, landed.hostMounts);
  const bindOwners = binds.length
    ? await hostPathOwners(landed.targetServerId, landed.targetId, teamId)
    : [];
  for (const m of state.hostMounts)
    if (
      isDataHostPath(m.hostPath) &&
      !binds.some((b) => b.sourcePath === m.hostPath) &&
      !landed.fileMounts.has(normalizePath(m.mountPath))
    )
      notes.push(
        `${m.hostPath} is mounted at ${m.mountPath} on {panel}, but nothing of ${landed.targetName} mounts that path here - what is in it was not copied.`,
      );
  notes.push(...unfilledStackBinds(landed, binds));
  const mayReadTheServer =
    (await isInstanceAdmin()) && (await canMountHostVolumes());
  const mayCopyHostPaths =
    bindsCopyFreely(binds, host.hostsNothing) || mayReadTheServer;
  // The panel names the volumes: on a server that also runs apps, one could be another team's.
  if (paired.value.length > 0 && !host.hostsNothing && !mayReadTheServer) {
    const message = `${svc.name}'s data is on a server that also runs apps here. Copying it needs instance admin and the host-volumes permission, so nothing was copied.`;
    return refuse({
      message: `${message}${await startIfStopped()}`,
      reason: message,
      note: message,
    });
  }

  if (paired.value.length === 0 && binds.length === 0) {
    if (paired.unclear.length > 0)
      return refuse({
        message: `${paired.unclear.join(" ")}${await startIfStopped()}`,
        reason: withPanel(paired.unclear.join(" "), panel),
      });
    await appendRunItem(input.runId, panel, {
      path,
      sourceKind: input.sourceKind,
      sourceName: svc.name,
      outcome: state.undetermined ? "manual" : "skipped",
      blocking: state.undetermined ?? false,
      targetKind: landed.targetKind,
      targetId: landed.targetId,
      message:
        notes.map(noteText).join(" ") ||
        "Nothing to move: this service has no data of its own on {panel}.",
    });
    await refreshCounts(input.runId, teamId);
    return {
      moved: 0,
      failed: 0,
      notes: notes.map((n) => saidHere(noteText(n))),
      sourceGone: false,
    };
  }

  // Asked BEFORE the stopService below, which cannot be taken back.
  if (!(await host.reachable())) {
    return refuse({
      message: `${host.unreachable}${await startIfStopped()}`,
      reason: `Deplo could not reach the machine ${svc.name}'s data is on, so it was never copied`,
      note: host.unreachable,
      sourceGone: true,
    });
  }

  if (state.running && (binds.length === 0 || !mayCopyHostPaths)) {
    const wanted = paired.value.map((p) => p.sourceVolume);
    const present = await host.volumesPresent(wanted);
    if (present && wanted.length > 0 && !wanted.some((n) => present.has(n))) {
      const message = `${svc.name} is running on {panel}, but none of the volumes it names (${wanted.join(", ")}) are on the machine {panel} says it runs on - so its data is somewhere else. Nothing was stopped and nothing was copied. Correct that machine's address under the Connect step and run the copy again.`;
      return refuse({
        message,
        reason: `None of ${svc.name}'s volumes are on the machine ${panel} says it runs on, so its data was never copied`,
        note: message,
      });
    }
  }

  if (landed.targetKind === "database") {
    // A floated first provision may still be running initdb into the very volume about to be replaced.
    const settled = await waitForProvision(landed.targetId, teamId);
    if (!settled)
      return refuse({
        message: `${landed.targetName} is still being created, so its data was not copied.${await startIfStopped()} Run the copy again once it is up.`,
        reason: `${landed.targetName} was still being created when the migration reached it, so its data was never copied`,
      });
  }

  const live = input.liveCopy === true;
  const markStarted = () =>
    markDataCopyStarted(
      { kind: landed.targetKind, id: landed.targetId },
      svc.name,
    );
  if (live && landed.targetKind === "database") {
    const exportDump = sourceClient(c).dataExport?.exportDump;
    if (!exportDump)
      return refuse({
        message: `Only another Deplo can hand over ${svc.name} without stopping it, so its data was not copied. Run the copy again with the source stopped.`,
        reason: `${svc.name} could not be copied without stopping it on ${panel}`,
      });
    await markStarted();
    const tally = newCopyTally();
    const aborter = new AbortController();
    inFlightCopies.set(input.runId, aborter);
    try {
      const restored = await restoreDumpInto(
        landed,
        teamId,
        (recipient) => exportDump(svc, recipient),
        { onBytes: input.onBytes, signal: aborter.signal },
      );
      if (!restored.ok) {
        const message = `${svc.name}: ${restored.message}`;
        return refuse({
          message,
          reason: withPanel(restored.message, panel),
          note: message,
        });
      }
      tally.moved++;
      notes.push(
        `${landed.targetName} holds a snapshot of ${svc.name} taken while it kept running on {panel}. Anything written there after the copy is not here.`,
      );
    } finally {
      inFlightCopies.delete(input.runId);
    }
    return settle({
      input,
      teamId,
      panel,
      path,
      svc,
      landed,
      ranBefore,
      notes,
      tally,
      live,
    });
  }

  try {
    if (!live) {
      // Recorded first: a stop can take minutes, and a Deplo that dies in it has to know what it owes.
      if (mayRun)
        await recordSourceStopped(
          input.runId,
          input.sourceId,
          input.sourceKind,
        );
      await sourceClient(c).stopService(input.sourceKind, input.sourceId);
      stoppedThere = true;
    }
  } catch (e) {
    const why = e instanceof Error ? e.message : `${panel} refused`;
    if (mayRun) {
      if (e instanceof PanelUnreachableError) {
        const undone = await startAgainThere();
        // No answer is not a refusal: that stop may still finish after this start, so the run's end starts it once more.
        await recordSourceStopped(
          input.runId,
          input.sourceId,
          input.sourceKind,
        );
        return refuse({
          message: `{panel} did not confirm that ${svc.name} stopped (${why}), so its data was not copied. ${undone} Run the copy again.`,
          reason: `${panel} did not confirm that ${svc.name} stopped, so its data was never copied`,
        });
      }
      let undone = "";
      if (e instanceof StopAcceptedError)
        undone = ` ${await startAgainThere()}`;
      else await forgetSourceStopped(input.runId, input.sourceId);
      return refuse({
        message: `${svc.name} ${state.running ? "is" : "may be"} still running on {panel} and would not stop (${why}), so its data was not copied - copying a volume being written to would arrive corrupted.${undone} Run the copy again.`,
        reason: `${svc.name} would not stop on ${panel}, so its data was never copied`,
      });
    }
    notes.push(
      `{panel} would not stop ${svc.name} (${why}), but nothing of it is running there, so its data was read as it is.`,
    );
  }
  const giveUp = async (what: string, e: unknown): Promise<DataMoveResult> => {
    const why = errorMessage(e, "it failed");
    return refuse({
      message: `${what} (${why}), so ${svc.name}'s data was not copied.${await startIfStopped()} Run the copy again.`,
      reason: `${what}, so ${svc.name}'s data was never copied`,
    });
  };

  let connection: Awaited<ReturnType<typeof host.connect>>;
  try {
    // Untarring into a volume a container is still writing to is the same mistake in the other direction.
    if (!(await neverDeployedHere(landed, teamId))) {
      try {
        await stopStackOn(landed.targetServerId, landed.targetSlug);
      } catch (e) {
        throw new TargetWouldNotStop(e);
      }
      await recordStoppedForCopy(landed, teamId);
    }
    connection = await host.connect(landed.targetServerId);
  } catch (e) {
    return giveUp(
      e instanceof TargetWouldNotStop
        ? `${landed.targetName} would not stop here, and copying into data it may still be writing would arrive corrupted`
        : `Deplo could not get ${landed.targetName} ready for the copy`,
      e instanceof TargetWouldNotStop ? e.cause : e,
    );
  }

  await markStarted();
  const tally = newCopyTally();
  for (const why of paired.unclear) {
    tally.notCopied++;
    tally.lost.push(saidHere(why));
    notes.push(blocker(why));
  }
  const { source, dest, close } = connection;
  const aborter = new AbortController();
  inFlightCopies.set(input.runId, aborter);
  const ctx: CopyContext = {
    credential: c,
    runId: input.runId,
    panel,
    path,
    svc,
    landed,
    running: ranBefore,
    live,
    sourceServerId: host.serverId ?? "",
    source,
    dest,
    signal: aborter.signal,
    onBytes: input.onBytes,
    notes,
    tally,
  };
  try {
    await copyPairedVolumes(ctx, paired.value);
    await copyBindMounts(ctx, binds, bindOwners, mayCopyHostPaths);
  } catch (e) {
    if (isCopyAborted(e)) throw e;
    // Counted as a failure, so the restart below still runs.
    const message = errorMessage(e, "the copy failed");
    tally.failed++;
    tally.lost.push(message);
    notes.push(blocker(`The copy stopped part way: ${message}`));
  } finally {
    inFlightCopies.delete(input.runId);
    close();
  }

  if (
    stoppedThere &&
    owedStart &&
    tally.moved === 0 &&
    tally.failed + tally.notCopied > 0
  )
    notes.push(await startAgainThere());

  return settle({
    input,
    teamId,
    panel,
    path,
    svc,
    landed,
    ranBefore,
    notes,
    tally,
    live,
  });
}

async function settle(o: {
  input: MoveInput;
  teamId: string;
  panel: string;
  path: string;
  svc: SourceService;
  landed: Landed;
  ranBefore: boolean;
  notes: Note[];
  tally: CopyTally;
  live: boolean;
}): Promise<DataMoveResult> {
  const { input, teamId, panel, path, svc, landed, notes, tally, live } = o;
  const saidHere = (text: string) => withPanel(text, panel);
  if (
    landed.targetKind === "database" &&
    tally.failed === 0 &&
    tally.notCopied === 0
  ) {
    const verdict = await startAndVerifyDatabase(
      landed,
      teamId,
      tally.moved > 0,
    );
    await appendRunItem(input.runId, panel, {
      path,
      sourceKind: input.sourceKind,
      sourceName: svc.name,
      sourceId: svc.id,
      outcome: verdict.ok ? "created" : "failed",
      targetKind: "database",
      targetId: landed.targetId,
      message: verdict.message,
    });
    if (!verdict.ok) {
      tally.failed++;
      if (tally.moved > 0) tally.lost.push(verdict.message);
    }
  }

  const marker = { kind: landed.targetKind, id: landed.targetId } as const;
  if (tally.lost.length > 0)
    await markDataCopyFailed(marker, tally.lost.join(" | "));
  else await clearDataCopyError(marker);

  const stoppedOnBothSides = `${landed.targetName} is stopped on both sides. Press Deploy when the traffic should follow the data.`;
  if (tally.moved > 0 && live)
    notes.push(
      landed.targetKind === "app"
        ? `${svc.name} still serves on {panel}, and ${landed.targetName} here is a copy of it. Press Deploy to start the copy, and move the domains over when you want the traffic to follow.`
        : `${svc.name} still serves on {panel}. Point your apps at ${landed.targetName} when you switch over.`,
    );
  else if (
    tally.moved > 0 &&
    tally.lost.length === 0 &&
    landed.targetKind === "app"
  )
    notes.push(stoppedOnBothSides);
  if (tally.empty > 0 && tally.moved === 0)
    notes.push(
      tally.missing === tally.empty && !o.ranBefore
        ? `Nothing was copied for ${landed.targetName}: it was never started on {panel}, so it has no data there yet. Press Deploy and it starts fresh.`
        : tally.missing === tally.empty
          ? `Nothing was copied for ${landed.targetName}: none of the volumes {panel} names are on the machine it says ${svc.name} runs on.`
          : `Nothing was copied for ${landed.targetName}: every volume it has on {panel} is empty.`,
    );
  if (
    o.ranBefore &&
    tally.empty > 0 &&
    tally.moved + tally.failed + tally.notCopied === 0
  )
    notes.push(
      landed.targetKind === "app"
        ? stoppedOnBothSides
        : `${svc.name} is stopped on {panel}.`,
    );

  await new Report(input.runId, panel, [path]).notes(
    input.sourceKind,
    svc.name,
    notes,
    { kind: landed.targetKind, id: landed.targetId },
  );

  await refreshCounts(input.runId, teamId);
  await recordActivity(
    landed.targetKind === "app" ? "app" : "database",
    activityText("migrations.dataMoved", {
      count: tally.moved,
      panel,
      ...namedTarget(
        landed.targetKind === "app" ? "app" : "database",
        landed.targetName,
      ),
    }),
    (await getCurrentUser())?.name ?? "someone",
    landed.targetKind === "app" ? landed.targetId : null,
    teamId,
    null,
    landed.targetKind === "database" ? landed.targetId : null,
  );

  return {
    moved: tally.moved,
    failed: tally.failed + tally.notCopied,
    notes: notes.map((n) => saidHere(noteText(n))),
    sourceGone: tally.sourceGone,
  };
}
