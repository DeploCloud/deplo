import "server-only";

import { asc, inArray, lt } from "drizzle-orm";

import { getDb, type DbTx } from "../db/client";
import {
  workloadTransfers,
  type PortsKind,
} from "../db/schema/control-plane/network";
import { newId, nowIso } from "../ids";

const KEEP_MONTHS = 24;

/** Ungated: written in the transaction that moves the App or the database. */
export async function recordWorkloadTransfer(
  tx: DbTx,
  move: {
    kind: PortsKind;
    workloadId: string;
    fromTeamId: string;
    toTeamId: string;
  },
): Promise<void> {
  await tx
    .insert(workloadTransfers)
    .values({ id: newId("wtr"), ...move, at: nowIso() });
}

/** The team an App or a database had at a time; `today` is its team now, null for one deleted since. */
export type TeamAt = (
  workloadId: string,
  ms: number,
  today: string | null,
) => string | null;

export async function loadTeamAt(workloadIds: string[]): Promise<TeamAt> {
  const moves = workloadIds.length
    ? await getDb()
        .select()
        .from(workloadTransfers)
        .where(inArray(workloadTransfers.workloadId, workloadIds))
        .orderBy(asc(workloadTransfers.at))
    : [];
  return (workloadId, ms, today) => {
    const mine = moves.filter((m) => m.workloadId === workloadId);
    return (
      mine.find((m) => Date.parse(m.at) > ms)?.fromTeamId ??
      today ??
      mine.at(-1)?.toTeamId ??
      null
    );
  };
}

/** The maintenance sweep: no log is kept this long. */
export async function sweepWorkloadTransfers(now = new Date()): Promise<void> {
  const cutoff = new Date(now);
  cutoff.setMonth(cutoff.getMonth() - KEEP_MONTHS);
  await getDb()
    .delete(workloadTransfers)
    .where(lt(workloadTransfers.at, cutoff.toISOString()));
}
