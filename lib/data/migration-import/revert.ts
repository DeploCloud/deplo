import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { sharedEnvVars as sharedVarsTable } from "../../db/schema/control-plane/env-vars";
import {
  migrationRunItems as itemsTable,
  migrationRuns as runsTable,
} from "../../db/schema/control-plane/migration";
import { environments as environmentsTable } from "../../db/schema/control-plane/projects";
import { nowIso } from "../../ids";
import { getCurrentUser } from "../../auth/current-user";
import { recordActivity } from "../activity";
import { runAsMigration } from "../migration-guard";
import { publishMigrationChanged } from "../../graphql/pubsub";
import { assertTeamStays } from "../team-lifecycle/empty-team";
import { assertImportGate } from "./gates";
import { appendRunItem, refreshCounts, releaseMigrating } from "./run-report";
import { removeMigrationSources } from "./source-agents";
import { userError } from "../../i18n/user-error";
import { activityText } from "../../i18n/activity-text";
import { reason, reportText } from "../../migration/report-text";

// What the run's log names as left behind is still here, so the run must not read as undone.
const PARTLY_REVERTED = "partly-reverted";

export async function stopMigration(runId: string): Promise<void> {
  const { teamId } = await assertImportGate();
  await getDb()
    .update(runsTable)
    .set({ status: "stopped", finishedAt: nowIso() })
    .where(
      and(
        eq(runsTable.id, runId),
        eq(runsTable.teamId, teamId),
        eq(runsTable.status, "running"),
      ),
    );
  await undoMigration(runId);
}

export async function undoMigration(
  runId: string,
  opts: { forceSourceRemoval?: boolean } = {},
): Promise<void> {
  const { teamId } = await assertImportGate();
  await releaseMigrating(runId);
  await revertMigration(runId, { undo: true });
  await removeMigrationSources(runId, teamId, {
    force: opts.forceSourceRemoval !== false,
  });
  await refreshCounts(runId, teamId);
}

export interface RevertResultDTO {
  apps: number;
  databases: number;
  environments: number;
  projects: number;
  sharedVars: number;
  failed: string[];
}

export async function revertMigration(
  runId: string,
  opts: { undo?: boolean } = {},
): Promise<RevertResultDTO> {
  return runAsMigration(() => runRevertMigration(runId, opts));
}

async function runRevertMigration(
  runId: string,
  opts: { undo?: boolean },
): Promise<RevertResultDTO> {
  const { teamId } = await assertImportGate();
  const [run] = await getDb()
    .select({ status: runsTable.status })
    .from(runsTable)
    .where(and(eq(runsTable.id, runId), eq(runsTable.teamId, teamId)))
    .limit(1);
  if (!run) throw userError("migrations.notFound");
  if (run.status === "reverted" || run.status === PARTLY_REVERTED) {
    if (!opts.undo) throw userError("migrations.alreadyReverted");
    return {
      apps: 0,
      databases: 0,
      environments: 0,
      projects: 0,
      sharedVars: 0,
      failed: [],
    };
  }

  const items = await getDb()
    .select({
      sourceName: itemsTable.sourceName,
      targetKind: itemsTable.targetKind,
      targetId: itemsTable.targetId,
      outcome: itemsTable.outcome,
    })
    .from(itemsTable)
    .where(
      and(
        eq(itemsTable.runId, runId),
        inArray(itemsTable.outcome, ["created", "skipped"]),
      ),
    )
    .orderBy(itemsTable.seq);
  // A target first reported as skipped was here before this run, whatever data the run then copied into it.
  const first = new Map(
    items.toReversed().map((r) => [r.targetId, r.outcome] as const),
  );
  const rows = items.filter(
    (r) => r.outcome === "created" && first.get(r.targetId) === "created",
  );

  const idsOf = (kind: string) => [
    ...new Set(
      rows
        .filter((r) => r.targetKind === kind && r.targetId)
        .map((r) => r.targetId!),
    ),
  ];
  const nameOf = (id: string) =>
    rows.find((r) => r.targetId === id)?.sourceName ?? id;

  const failed: { name: string; message: string }[] = [];
  const result: RevertResultDTO = {
    apps: 0,
    databases: 0,
    environments: 0,
    projects: 0,
    sharedVars: 0,
    failed: [],
  };
  const notRemoved = (id: string, e: unknown) => {
    const name = nameOf(id);
    const message = reportText("undo.refused", { name, error: reason(e) });
    failed.push({ name, message });
  };

  const appIds = idsOf("app");
  // Before anything goes: refused further down, it would leave the Apps without their databases.
  await assertTeamStays(teamId, appIds);
  if (appIds.length > 0) {
    const { deleteApps } = await import("../apps/delete");
    try {
      result.apps = await deleteApps(appIds);
    } catch (e) {
      failed.push({
        name: "Apps",
        message: reportText("undo.appsRefused", { error: reason(e) }),
      });
    }
  }

  const { deleteDatabase } = await import("../databases/lifecycle");
  for (const id of idsOf("database")) {
    try {
      await deleteDatabase(id);
      result.databases += 1;
    } catch (e) {
      notRemoved(id, e);
    }
  }

  const projectIds = idsOf("project");
  const { deleteProject } = await import("../projects/lifecycle");
  for (const id of projectIds) {
    try {
      await deleteProject(id);
      result.projects += 1;
    } catch (e) {
      notRemoved(id, e);
    }
  }

  // By the id the run recorded: a variable of the same name made since is somebody else's.
  const varIds = await sharedVarsStillThere(idsOf("shared-var"));
  if (varIds.length > 0) {
    const { deleteSharedVar } = await import("../shared-vars/authoring");
    for (const id of varIds) {
      try {
        await deleteSharedVar(id);
        result.sharedVars += 1;
      } catch (e) {
        notRemoved(id, e);
      }
    }
  }

  const { deleteEnvironment } = await import("../environments");
  for (const id of idsOf("environment")) {
    if (await environmentIsGone(id)) continue;
    try {
      await deleteEnvironment(id);
      result.environments += 1;
    } catch (e) {
      notRemoved(id, e);
    }
  }

  for (const { name, message } of failed)
    await appendRunItem(runId, "the panel", {
      path: reportText("label.undo", { name }),
      sourceKind: "undo",
      sourceName: name,
      outcome: "failed",
      message,
    });
  result.failed = failed.map((f) => f.message);

  await getDb()
    .update(runsTable)
    .set({
      status: failed.length > 0 ? PARTLY_REVERTED : "reverted",
      finishedAt: nowIso(),
      reportSeenAt: nowIso(),
    })
    .where(and(eq(runsTable.id, runId), eq(runsTable.teamId, teamId)));
  publishMigrationChanged();

  await recordActivity(
    "project",
    activityText("migrations.reverted", {
      apps: result.apps,
      databases: result.databases,
      projects: result.projects,
    }),
    (await getCurrentUser())?.name ?? "Someone",
    null,
    teamId,
  );

  return result;
}

async function sharedVarsStillThere(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await getDb()
    .select({ id: sharedVarsTable.id })
    .from(sharedVarsTable)
    .where(inArray(sharedVarsTable.id, ids));
  return rows.map((r) => r.id);
}

async function environmentIsGone(id: string): Promise<boolean> {
  const rows = await getDb()
    .select({ id: environmentsTable.id })
    .from(environmentsTable)
    .where(eq(environmentsTable.id, id));
  return rows.length === 0;
}
