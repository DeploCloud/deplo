import "server-only";

import { and, desc, eq, inArray } from "drizzle-orm";

import { isSetupNeeded, setupKey } from "../../auth/setup";
import { getDb } from "../../db/client";
import { deploMoves } from "../../db/schema/control-plane/deplo-move";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import type {
  MoveWorkloadState,
  TargetMoveState,
  WorkloadKind,
} from "../../deplo-move/protocol";
import { isInstanceAdmin, requireInstanceAdmin } from "../../membership";
import {
  activeMoveRun,
  moveServerRows,
  moveWorkloadRows,
  targetMoveRow,
  type TargetMoveRow,
  type TargetMoveWorkloadRow,
} from "./runner";
import { schedulesPaused } from "./schedules";

export type MoveStatusStepKey = "copy" | "deploy" | "finish";
export type MoveStatusStepState = "waiting" | "running" | "done" | "failed";

export interface MoveStatusServer {
  id: string;
  name: string;
  targetId: string | null;
  targetName: string | null;
}

export interface MoveStatusWorkload {
  kind: WorkloadKind;
  id: string;
  name: string;
  state: MoveWorkloadState;
  // Why it failed or was left out. Empty otherwise.
  error: string;
}

export interface MoveStatus {
  id: string;
  state: TargetMoveState;
  error: string;
  steps: { key: MoveStatusStepKey; state: MoveStatusStepState }[];
  servers: MoveStatusServer[];
  workloads: MoveStatusWorkload[];
  peerUrl: string;
  // A cancel that left no account hands back the setup link, or the way in would be the server log.
  setupPath: string | null;
  rowsCopied: number;
  unreadable: number;
  startedBy: string;
  createdAt: string;
  finishedAt: string | null;
  canRetry: boolean;
  canCancel: boolean;
  // The copy landed and the move stopped: finishing here leaves out what did not come across.
  canFinishWithoutSource: boolean;
  // A failed app or database can be left out, so the rest of the move finishes.
  canSkip: boolean;
  // The copy landed: cancelling, finishing or skipping needs an instance admin, and this viewer is not one.
  needsAdminSignIn: boolean;
}

const OPEN_STATES: TargetMoveState[] = [
  "connected",
  "copying",
  "deploying",
  "failed",
];

export async function openTargetMove(): Promise<TargetMoveRow | null> {
  const [row] = await getDb()
    .select()
    .from(deploMoves)
    .where(
      and(
        eq(deploMoves.side, "target"),
        inArray(deploMoves.state, OPEN_STATES),
      ),
    )
    .orderBy(desc(deploMoves.createdAt))
    .limit(1);
  return row ?? null;
}

export function copyCommitted(row: TargetMoveRow): boolean {
  return row.rowsCopied > 0;
}

function stepsOf(
  row: TargetMoveRow,
  workloads: TargetMoveWorkloadRow[],
): MoveStatus["steps"] {
  const s = row.state as TargetMoveState;
  const committed = copyCommitted(row) || s === "deploying" || s === "done";
  const open = workloads.filter((w) =>
    ["waiting", "copying", "failed"].includes(w.state),
  );
  const broken = workloads.some(
    (w) => w.state === "failed" || w.state === "skipped",
  );
  let copy: MoveStatusStepState = "waiting";
  let deploy: MoveStatusStepState = "waiting";
  let finish: MoveStatusStepState = "waiting";
  if (s === "copying") copy = "running";
  else if (s === "deploying")
    [copy, deploy, finish] = open.length
      ? ["done", "running", "waiting"]
      : ["done", "done", "running"];
  else if (s === "done")
    [copy, deploy, finish] = ["done", broken ? "failed" : "done", "done"];
  else if (s === "failed" && !committed) copy = "failed";
  else if (s === "failed" && open.length) [copy, deploy] = ["done", "failed"];
  else if (s === "failed") [copy, deploy, finish] = ["done", "done", "failed"];
  return [
    { key: "copy", state: copy },
    { key: "deploy", state: deploy },
    { key: "finish", state: finish },
  ];
}

async function statusServers(moveId: string): Promise<MoveStatusServer[]> {
  const rows = await moveServerRows(moveId);
  const ids = rows.flatMap((r) => (r.targetServerId ? [r.targetServerId] : []));
  const names = new Map(
    (ids.length
      ? await getDb()
          .select({ id: serversTable.id, name: serversTable.name })
          .from(serversTable)
          .where(inArray(serversTable.id, ids))
      : []
    ).map((s) => [s.id, s.name] as const),
  );
  return rows.map((r) => ({
    id: r.serverId,
    name: r.name,
    targetId: r.targetServerId,
    targetName: r.targetServerId ? (names.get(r.targetServerId) ?? null) : null,
  }));
}

export async function moveStatus(id: string): Promise<MoveStatus | null> {
  const row = await targetMoveRow(id);
  if (!row) return null;
  const workloads = await moveWorkloadRows(id);
  const state = row.state as TargetMoveState;
  const running = activeMoveRun() === id;
  const open = state !== "done" && state !== "cancelled";
  // The viewer only matters once the copy landed: before it, the move page acts by its id alone.
  const adminOnly = open && copyCommitted(row);
  const admin = adminOnly && (await isInstanceAdmin());
  return {
    id: row.id,
    state,
    error: row.error,
    steps: stepsOf(row, workloads),
    servers: await statusServers(id),
    workloads: workloads.map((w) => ({
      kind: w.kind as WorkloadKind,
      id: w.workloadId,
      name: w.name,
      state: w.state as MoveWorkloadState,
      error: w.error,
    })),
    peerUrl: row.peerUrl ?? "",
    // A key the operator chose is never printed, so it is not handed out here either.
    setupPath:
      state === "cancelled" &&
      !process.env.DEPLO_SETUP_KEY?.trim() &&
      (await isSetupNeeded())
        ? `/setup?key=${encodeURIComponent(setupKey())}`
        : null,
    rowsCopied: row.rowsCopied,
    unreadable: row.unreadable,
    startedBy: row.startedBy,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt,
    canRetry: !running && state === "failed",
    canCancel: open && (!adminOnly || admin),
    canFinishWithoutSource:
      !running && state === "failed" && copyCommitted(row) && admin,
    canSkip:
      admin &&
      (state === "deploying" || state === "failed") &&
      workloads.some((w) => w.state === "failed"),
    needsAdminSignIn: adminOnly && !admin,
  };
}

export async function currentTargetMove(): Promise<string | null> {
  await requireInstanceAdmin();
  return (await openTargetMove())?.id ?? null;
}

export interface MoveBannerState {
  // copying: changes are paused. deploying: apps here may restart. stopped: it failed after the copy.
  phase: "copying" | "deploying" | "stopped" | null;
  peerUrl: string;
  // The progress page, for an instance admin only: its id is the key to retry and cancel.
  progressPath: string | null;
  schedulesPaused: boolean;
  canResumeSchedules: boolean;
}

// Read by the dashboard on every page, by anyone signed in; only an admin learns the move's id.
export async function moveBanner(): Promise<MoveBannerState | null> {
  const [open, paused] = await Promise.all([
    openTargetMove(),
    schedulesPaused(),
  ]);
  const phase =
    open?.state === "copying" || open?.state === "deploying"
      ? open.state
      : open?.state === "failed" && copyCommitted(open)
        ? "stopped"
        : null;
  if (!phase && !paused) return null;
  const admin = await isInstanceAdmin();
  return {
    phase,
    peerUrl: open?.peerUrl ?? "",
    progressPath: phase && admin && open ? `/moving/${open.id}` : null,
    schedulesPaused: paused,
    canResumeSchedules: paused && admin,
  };
}
