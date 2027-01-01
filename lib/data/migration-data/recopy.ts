import "server-only";

import { and, desc, eq, isNotNull, ne } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  migrationRunItems as itemsTable,
  migrationRuns as runsTable,
} from "../../db/schema/control-plane/migration";
import {
  reachesWholeTeam,
  requireActiveTeamId,
  requireCapability,
} from "../../membership";

import { requireAppCapability } from "../node-access";
import { appendRunItem } from "../migration-import/run-report";
import { runTargets } from "./landed-targets";
import { userError } from "../../i18n/user-error";
import { lines, reportText } from "../../migration/report-text";

export interface RecopySource {
  runId: string;
  sourceUrl: string;
  platform: string;
  sourceKind: string;
  sourceId: string;
  sourceName: string;
}

export async function recopySourceFor(
  kind: "app" | "database",
  id: string,
): Promise<RecopySource | null> {
  if (kind === "app") await requireAppCapability(id, "restore_backups");
  else {
    if (!(await reachesWholeTeam())) throw userError("notFound");
    await requireCapability("restore_backups");
  }
  const teamId = await requireActiveTeamId();
  const rows = await getDb()
    .select({
      runId: itemsTable.runId,
      sourceKind: itemsTable.sourceKind,
      sourceId: itemsTable.sourceId,
      sourceName: itemsTable.sourceName,
      sourceUrl: runsTable.sourceUrl,
      platform: runsTable.platform,
    })
    .from(itemsTable)
    .innerJoin(runsTable, eq(runsTable.id, itemsTable.runId))
    .where(
      and(
        eq(runsTable.teamId, teamId),
        eq(itemsTable.targetKind, kind),
        eq(itemsTable.targetId, id),
        isNotNull(itemsTable.sourceId),
        ne(itemsTable.sourceKind, "volume"),
      ),
    )
    .orderBy(desc(itemsTable.seq))
    .limit(1);
  const hit = rows[0];
  if (!hit?.sourceId) return null;
  return {
    runId: hit.runId,
    sourceUrl: hit.sourceUrl,
    platform: hit.platform,
    sourceKind: hit.sourceKind,
    sourceId: hit.sourceId,
    sourceName: hit.sourceName,
  };
}

export async function markRunTargetsUncopied(
  runId: string,
  why: string,
): Promise<number> {
  const rows = await getDb()
    .select({
      path: itemsTable.path,
      sourceKind: itemsTable.sourceKind,
      sourceId: itemsTable.sourceId,
      sourceName: itemsTable.sourceName,
      targetKind: itemsTable.targetKind,
      targetId: itemsTable.targetId,
      outcome: itemsTable.outcome,
    })
    .from(itemsTable)
    .where(eq(itemsTable.runId, runId));
  const seen = new Set<string>();
  let marked = 0;
  for (const r of rows) {
    if (r.outcome !== "created" && r.outcome !== "skipped") continue;
    if (r.targetKind !== "app" && r.targetKind !== "database") continue;
    if (!r.targetId || seen.has(r.targetId)) continue;
    seen.add(r.targetId);
    const { dataAlreadyCopiedInto, isUnfinishedCopy, markDataCopyFailed } =
      await import("../data-copy");
    const table = r.targetKind === "app" ? appsTable : databasesTable;
    const [cur] = await getDb()
      .select({ err: table.dataCopyError })
      .from(table)
      .where(eq(table.id, r.targetId))
      .limit(1);
    if (!cur) continue;
    // One volume of several may have landed before the copy was cut.
    if (
      !isUnfinishedCopy(cur.err) &&
      (cur.err || (await dataAlreadyCopiedInto(runId, r.targetId)))
    )
      continue;
    const reason = reportText("move.dataMissing", {
      service: r.sourceName,
      error: why.replace(/\.$/, ""),
    });
    await markDataCopyFailed({ kind: r.targetKind, id: r.targetId }, reason);
    await appendRunItem(runId, "the panel", {
      path: r.path,
      sourceKind: r.sourceKind,
      sourceId: r.sourceId,
      sourceName: r.sourceName,
      outcome: "failed",
      targetKind: r.targetKind,
      targetId: r.targetId,
      message: lines(
        reason,
        reportText("move.heldBack", { kind: r.targetKind }),
      ),
    });
    marked++;
  }
  return marked;
}

// The source ids whose workload here has all of its data: nothing says otherwise on it.
export async function servicesCopiedInRun(runId: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (const [sourceId, t] of await runTargets(runId)) {
    const table = t.targetKind === "app" ? appsTable : databasesTable;
    const [cur] = await getDb()
      .select({ err: table.dataCopyError })
      .from(table)
      .where(eq(table.id, t.targetId))
      .limit(1);
    if (cur && !cur.err) out.add(sourceId);
  }
  return out;
}
