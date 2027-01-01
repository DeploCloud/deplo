import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { migrationRuns as runsTable } from "../../db/schema/control-plane/migration";
import { publishMigrationChanged } from "../../graphql/pubsub";
import { restartSourcesStoppedByRun } from "../migration-data/source-cutover";
import { assertImportGate } from "../migration-import/gates";
import { stopMigration } from "../migration-import/revert";
import { appendRunItem } from "../migration-import/run-report";
import {
  STALE_MS,
  credentialFor,
  panelNameFor,
  type RunRow,
} from "./runner-state";
import { lines, reason, reportText } from "../../migration/report-text";

export async function requestStopMigrationRun(runId: string): Promise<void> {
  const { teamId } = await assertImportGate();
  const [row] = await getDb()
    .update(runsTable)
    .set({ stopRequested: true })
    .where(and(eq(runsTable.id, runId), eq(runsTable.teamId, teamId)))
    .returning({
      heartbeatAt: runsTable.heartbeatAt,
      status: runsTable.status,
    });
  publishMigrationChanged();
  if (!row || row.status !== "running") return;

  const beatAt = row.heartbeatAt ? Date.parse(row.heartbeatAt) : 0;
  if (Date.now() - beatAt < STALE_MS) return;
  await stopRun(runId);
}

async function stopState(runId: string) {
  const [r] = await getDb()
    .select({ stop: runsTable.stopRequested, status: runsTable.status })
    .from(runsTable)
    .where(eq(runsTable.id, runId))
    .limit(1);
  return r;
}

export async function stopWanted(runId: string): Promise<boolean> {
  const r = await stopState(runId);
  return !r || r.status !== "running" || r.stop;
}

export async function stopped(runId: string): Promise<boolean> {
  const r = await stopState(runId);
  if (!r || r.status !== "running") return true;
  if (!r.stop) return false;
  await stopRun(runId);
  return true;
}

/** Starts again on the old panel what the run stopped there; says so, or nothing when it had stopped nothing. */
export async function putSourcesBack(
  row: RunRow,
  keep?: (serviceId: string) => boolean,
): Promise<string> {
  let back = { restarted: 0, left: [] as string[] };
  try {
    const c = await credentialFor(row);
    back = await restartSourcesStoppedByRun(
      row.id,
      { kind: c.kind, baseUrl: c.url, apiKey: c.apiKey },
      keep,
    );
  } catch (e) {
    back.left.push(reportText("run.sourcesNotRestarted", { error: reason(e) }));
  }
  return lines(
    back.restarted > 0 &&
      reportText("run.sourcesRestarted", { count: back.restarted }),
    ...back.left,
  );
}

async function stopRun(runId: string): Promise<void> {
  const [row] = await getDb()
    .select()
    .from(runsTable)
    .where(eq(runsTable.id, runId))
    .limit(1);
  try {
    await stopMigration(runId);
  } finally {
    // After the undo: what was made here may hold the very port the source publishes.
    const back = row ? await putSourcesBack(row) : "";
    if (row && (back || row.phase === "data"))
      await appendRunItem(runId, panelNameFor(row), {
        path: reportText("label.migration"),
        sourceKind: "run",
        sourceName: "Migration",
        outcome: "manual",
        message: lines(
          reportText(
            row.phase === "data" ? "run.stoppedInData" : "run.stoppedEarly",
          ),
          back,
        ),
      });
  }
  await getDb()
    .update(runsTable)
    .set({ apiKeyEnc: null, runnerOwner: null, phase: "done" })
    .where(eq(runsTable.id, runId));
  publishMigrationChanged();
}
