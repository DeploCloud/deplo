import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { migrationRuns as runsTable } from "../../db/schema/control-plane/migration";
import { requireActiveTeamId } from "../../membership";
import { reportText } from "../../migration/report-text";

// A copy that keeps the source running lands every job paused, or both copies would run it.
export async function isLiveCopy(runId: string | null): Promise<boolean> {
  if (!runId) return false;
  const teamId = await requireActiveTeamId();
  const [run] = await getDb()
    .select({ liveCopy: runsTable.liveCopy })
    .from(runsTable)
    .where(and(eq(runsTable.id, runId), eq(runsTable.teamId, teamId)));
  return run?.liveCopy ?? false;
}

export function pausedNote(
  name: string,
  landed: { crons?: number; schedules?: number },
): string | null {
  const { crons = 0, schedules = 0 } = landed;
  if (!crons && !schedules) return null;
  return reportText("live.paused", {
    kind: crons && schedules ? "both" : crons ? "crons" : "schedules",
    crons,
    schedules,
    name,
  });
}
