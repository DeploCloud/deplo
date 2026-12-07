import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getCurrentUser } from "../../auth/current-user";
import { logSetupLink } from "../../auth/setup";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  deploMoveServers,
  deploMoveWorkloads,
} from "../../db/schema/control-plane/deplo-move";
import * as moveClient from "../../deplo-move/client";
import type {
  MoveWorkloadState,
  WorkloadKind,
} from "../../deplo-move/protocol";
import { removeUploads } from "../../deploy/upload";
import { recordActivity } from "../activity";
import { nowIso } from "../../ids";
import { requireInstanceAdmin } from "../../membership";
import { teardownOrQueue } from "../teardown-queue";
import { wipeForMove } from "./restore";
import {
  activeMoveRun,
  credentialOf,
  finishWithoutOldDeplo,
  launchMove,
  moveWorkloadRows,
  setMoveState,
  stopMoveRun,
  targetMoveRow,
  type TargetMoveRow,
  type TargetMoveWorkloadRow,
} from "./runner";
import { invalidateSchedulesPaused } from "./schedules";
import {
  NOWHERE,
  clashesFor,
  emptinessProblem,
  holdsWorkloads,
  inspect,
  starterName,
  type Inspection,
} from "./target-connect";
import { copyCommitted, moveStatus, type MoveStatus } from "./target-status";
import { leaveOutHere } from "./workload-copy";

// The new Deplo's side of a Deplo move (ADR-0035).

export interface MoveServerMapEntry {
  from: string;
  to: string | null;
}

const NO_SUCH_MOVE = "There is no such move on this Deplo.";
const ANOTHER_RUNNING = "Another move is running on this Deplo right now.";
export const SKIPPED_BY_HAND =
  "Left out by an instance admin: deploy it and bring its data here by hand.";

// Every old server once, in the old Deplo's order: an entry left out takes its default.
function resolveMap(
  found: Inspection,
  map: MoveServerMapEntry[],
): { serverId: string; targetServerId: string | null; name: string }[] {
  const given = new Map<string, string | null>();
  for (const e of map) {
    if (!found.servers.some((s) => s.id === e.from))
      throw new Error(
        "The server map names a server the old Deplo does not have.",
      );
    given.set(e.from, e.to?.trim() || null);
  }
  return found.servers.map((s) => {
    if (s.role === "import")
      return { serverId: s.id, targetServerId: null, name: s.name };
    const to = given.has(s.id) ? given.get(s.id)! : s.target;
    if (!to || !s.choices.includes(to))
      throw new Error(
        s.role === "workloads" && holdsWorkloads(s)
          ? `${s.name} holds apps or databases, so it needs a server here that runs apps.`
          : `${s.name} needs a server here that can ${NOWHERE[s.role]}.`,
      );
    return { serverId: s.id, targetServerId: to, name: s.name };
  });
}

export async function startMove(
  id: string,
  map: MoveServerMapEntry[] = [],
): Promise<MoveStatus> {
  await requireInstanceAdmin();
  const row = await targetMoveRow(id);
  if (!row) throw new Error(NO_SUCH_MOVE);
  if (row.state !== "connected")
    throw new Error("This move has already started.");
  if (activeMoveRun()) throw new Error(ANOTHER_RUNNING);
  const empty = await emptinessProblem();
  if (empty) throw new Error(empty);
  const found = await inspect(credentialOf(row));
  if (found.problems.length) throw new Error(found.problems[0]);
  const entries = resolveMap(found, map);
  const lands = new Map(entries.map((e) => [e.serverId, e.targetServerId]));
  const [clash] = clashesFor(found, (from) => lands.get(from));
  if (clash) throw new Error(clash);
  const startedBy = await starterName();
  const now = nowIso();
  await getDb().transaction(async (tx) => {
    await tx.delete(deploMoveServers).where(eq(deploMoveServers.moveId, id));
    if (entries.length)
      await tx.insert(deploMoveServers).values(
        entries.map((e, position) => ({
          moveId: id,
          ...e,
          position,
          updatedAt: now,
        })),
      );
  });
  await setMoveState(id, "copying", { error: "", startedBy });
  launchMove(id);
  return (await moveStatus(id))!;
}

// Public by id: the copy signs everyone out, so the move page cannot lean on a session.
export async function retryMove(id: string): Promise<MoveStatus> {
  const row = await targetMoveRow(id);
  if (!row) throw new Error(NO_SUCH_MOVE);
  if (activeMoveRun() === id) return (await moveStatus(id))!;
  if (row.state === "done") throw new Error("This move has already finished.");
  if (row.state === "cancelled")
    throw new Error("This move was cancelled: start a new one.");
  if (row.state === "connected")
    throw new Error("This move has not started yet.");
  if (activeMoveRun()) throw new Error(ANOTHER_RUNNING);
  const committed = copyCommitted(row);
  if (committed)
    await getDb()
      .update(deploMoveWorkloads)
      .set({ state: "waiting", error: "", updatedAt: nowIso() })
      .where(
        and(
          eq(deploMoveWorkloads.moveId, id),
          inArray(deploMoveWorkloads.state, ["failed", "copying"]),
        ),
      );
  await setMoveState(id, committed ? "deploying" : "copying", { error: "" });
  launchMove(id);
  return (await moveStatus(id))!;
}

// Every workload goes, whatever its row says: a retry resets one to waiting after it was deployed here.
async function tearDownDeployed(
  workloads: TargetMoveWorkloadRow[],
): Promise<() => Promise<void>> {
  const appIds = workloads
    .filter((w) => w.kind === "app")
    .map((w) => w.workloadId);
  const dbIds = workloads
    .filter((w) => w.kind === "database")
    .map((w) => w.workloadId);
  const db = getDb();
  const [apps, dbs] = await Promise.all([
    appIds.length
      ? db
          .select({
            id: appsTable.id,
            name: appsTable.name,
            serverId: appsTable.serverId,
            key: appsTable.slug,
          })
          .from(appsTable)
          .where(inArray(appsTable.id, appIds))
      : [],
    dbIds.length
      ? db
          .select({
            id: databasesTable.id,
            name: databasesTable.name,
            serverId: databasesTable.serverId,
            key: databasesTable.host,
          })
          .from(databasesTable)
          .where(inArray(databasesTable.id, dbIds))
      : [],
  ]);
  // Queued after the wipe: an entry names no team, so the wipe neither drops it nor points it at one.
  return async () => {
    for (const s of [...apps, ...dbs])
      await teardownOrQueue({
        serverId: s.serverId,
        deployKey: s.key,
        projectLabel: s.id,
        label: s.name,
        teamId: null,
      }).catch((e) =>
        console.error(`[deplo-move] could not remove ${s.name} here:`, e),
      );
    for (const id of appIds) await removeUploads(id);
  };
}

// Once the copy lands, the old Deplo's people may already work here: only one of its instance admins wipes it.
async function requireAdminOnceCopied(row: TargetMoveRow): Promise<void> {
  const copied =
    copyCommitted(row) ||
    (row.state !== "connected" && (await emptinessProblem()) !== null);
  if (copied) await requireInstanceAdmin();
}

// Any time before the move is done: the old Deplo starts what it paused, this one goes back to setup.
export async function cancelMove(id: string): Promise<MoveStatus> {
  let row = await targetMoveRow(id);
  if (!row) throw new Error(NO_SUCH_MOVE);
  if (row.state === "cancelled") return (await moveStatus(id))!;
  if (row.state === "done")
    throw new Error(
      "This move has finished, so it can no longer be cancelled.",
    );
  await requireAdminOnceCopied(row);
  const running = activeMoveRun();
  if (running && running !== id) throw new Error(ANOTHER_RUNNING);
  if (running) {
    await stopMoveRun(id);
    row = (await targetMoveRow(id))!;
    await requireAdminOnceCopied(row);
  }

  let note = "";
  try {
    await moveClient.cancel(credentialOf(row));
  } catch (e) {
    // 401: the old Deplo no longer knows the code, so there is nothing left to cancel there.
    if (!(e instanceof moveClient.MoveRefusedError && e.status === 401))
      note =
        "The old Deplo could not be told: cancel the move there too. Anything paused there starts again on its own.";
  }
  const copied =
    row.state !== "connected" &&
    (copyCommitted(row) || (await emptinessProblem()) !== null);
  if (copied) {
    const tearDown = await tearDownDeployed(await moveWorkloadRows(id));
    await getDb().transaction((tx) => wipeForMove(tx));
    await tearDown();
  }
  await setMoveState(id, "cancelled", {
    error: note,
    schedulesPaused: false,
    finishedAt: nowIso(),
  });
  invalidateSchedulesPaused();
  if (copied) await logSetupLink().catch(() => {});
  return (await moveStatus(id))!;
}

function refuseWhileRunning(id: string): void {
  const running = activeMoveRun();
  if (running === id)
    throw new Error("The move is still running: wait for it to stop.");
  if (running) throw new Error(ANOTHER_RUNNING);
}

async function oldDeploAnswers(row: TargetMoveRow): Promise<boolean> {
  try {
    await moveClient.hello(credentialOf(row));
    return true;
  } catch {
    return false;
  }
}

// For an old Deplo that is gone for good. Only after the copy, so only an instance admin signed in here.
export async function finishMoveWithoutSource(id: string): Promise<MoveStatus> {
  const row = await targetMoveRow(id);
  if (!row) throw new Error(NO_SUCH_MOVE);
  if (row.state === "done") throw new Error("This move has already finished.");
  if (row.state !== "failed" || !copyCommitted(row))
    throw new Error(
      "Only a move that stopped after the copy can finish without the old Deplo.",
    );
  await requireInstanceAdmin();
  refuseWhileRunning(id);
  if (await oldDeploAnswers(row))
    throw new Error("The old Deplo answers again: try again instead.");
  refuseWhileRunning(id);
  const user = await getCurrentUser();
  const actor = user?.name || user?.username || "Someone on the move page";
  if (!(await finishWithoutOldDeplo(id, actor)))
    throw new Error("This move changed meanwhile: reload the page.");
  return (await moveStatus(id))!;
}

// A workload that keeps failing must not hold the rest hostage: an admin leaves it out, and the move finishes.
export async function skipMoveWorkload(
  id: string,
  kind: WorkloadKind,
  workloadId: string,
): Promise<MoveStatus> {
  await requireInstanceAdmin();
  const row = await targetMoveRow(id);
  if (!row) throw new Error(NO_SUCH_MOVE);
  if (
    !copyCommitted(row) ||
    (row.state !== "deploying" && row.state !== "failed")
  )
    throw new Error(
      "Only a move that is deploying apps here can leave one out.",
    );
  const [skipped] = await getDb()
    .update(deploMoveWorkloads)
    .set({
      state: "skipped" satisfies MoveWorkloadState,
      error: SKIPPED_BY_HAND,
      updatedAt: nowIso(),
    })
    .where(
      and(
        eq(deploMoveWorkloads.moveId, id),
        eq(deploMoveWorkloads.kind, kind),
        eq(deploMoveWorkloads.workloadId, workloadId),
        eq(deploMoveWorkloads.state, "failed"),
      ),
    )
    .returning({ name: deploMoveWorkloads.name });
  if (!skipped)
    throw new Error("Only an app or database that failed can be left out.");
  const teamId = await leaveOutHere(id, { kind, id: workloadId });
  const user = await getCurrentUser();
  await recordActivity(
    kind,
    `Left ${skipped.name} out of the copy from ${row.peerUrl ?? "the old Deplo"}`,
    user?.name || user?.username || "An instance admin",
    kind === "app" ? workloadId : null,
    teamId,
    null,
    kind === "database" ? workloadId : null,
  );
  // Nothing else left to copy: the run only has to tell the old Deplo it is done.
  const open = (await moveWorkloadRows(id)).some((w) =>
    ["waiting", "copying", "failed"].includes(w.state),
  );
  if (!open && row.state === "failed" && !activeMoveRun()) {
    await setMoveState(id, "deploying", { error: "" });
    launchMove(id);
  }
  return (await moveStatus(id))!;
}
