import "server-only";

import { and, count, eq } from "drizzle-orm";

import { actorName, getCurrentUser } from "../../auth/current-user";
import { currentExtension } from "../../auth/request-context";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { cronJobs as cronJobsTable } from "../../db/schema/control-plane/crons";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { newId, nowIso } from "../../ids";
import { userError } from "../../i18n/user-error";
import type { CronTargetKind } from "../../types/cron";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import type { CronJobDTO } from "./dto";
import { assertRunAsAllowed, gateApp, gateDatabase, gateJob } from "./gates";
import { validateEnv, writeEnv } from "./job-env";
import { buildPatch, type CronJobInput } from "./job-validate";
import { oneJob } from "./listing";
import { stopRunsOf } from "./runs";
import { assertServiceInTarget } from "./target-services";

const MAX_JOBS_PER_TARGET = 20;

export async function setCronEnabled(
  targetKind: CronTargetKind,
  targetId: string,
  enabled: boolean,
): Promise<void> {
  await writeCronEnabled(targetKind, targetId, enabled);
}

export async function writeCronEnabled(
  targetKind: CronTargetKind,
  targetId: string,
  enabled: boolean,
): Promise<void> {
  const actor = await actorName();
  if (targetKind === "app") {
    const { app, teamId } = await gateApp(targetId);
    const rows = await getDb()
      .update(appsTable)
      .set({ cronEnabled: enabled, updatedAt: nowIso() })
      .where(and(eq(appsTable.id, targetId), eq(appsTable.teamId, teamId)))
      .returning({ id: appsTable.id });
    if (rows.length === 0) throw userError("apps.notFound");
    await recordActivity(
      "cron",
      activityText(enabled ? "crons.enabledApp" : "crons.disabledApp", {
        app: app.name,
      }),
      actor,
      targetId,
    );
    return;
  }
  const { teamId } = await gateDatabase(targetId);
  const rows = await getDb()
    .update(databasesTable)
    .set({ cronEnabled: enabled })
    .where(
      and(eq(databasesTable.id, targetId), eq(databasesTable.teamId, teamId)),
    )
    .returning({ name: databasesTable.name });
  if (rows.length === 0) throw userError("databases.notFound");
  await recordActivity(
    "cron",
    activityText(enabled ? "crons.enabledDatabase" : "crons.disabledDatabase", {
      database: rows[0].name,
    }),
    actor,
    null,
    teamId,
    null,
    targetId,
  );
}

export async function createCronJob(
  targetKind: CronTargetKind,
  targetId: string,
  input: CronJobInput,
): Promise<CronJobDTO> {
  return insertCronJob(targetKind, targetId, input);
}

export async function insertCronJob(
  targetKind: CronTargetKind,
  targetId: string,
  input: CronJobInput,
): Promise<CronJobDTO> {
  const user = await getCurrentUser();
  const actor = await actorName();
  const gated =
    targetKind === "app"
      ? await gateApp(targetId)
      : { app: null, teamId: (await gateDatabase(targetId)).teamId };
  const teamId = gated.teamId;
  assertServiceInTarget(input.service?.trim(), gated.app);

  if (input.name === undefined) throw userError("crons.name.required");
  if (input.command === undefined) throw userError("crons.command.required");
  if (input.schedule === undefined) throw userError("crons.schedule.required");

  const patch = buildPatch(input);
  await assertRunAsAllowed(gated.app, patch.user);
  const env = input.env ? validateEnv(input.env) : [];
  const [{ n: existing }] = await getDb()
    .select({ n: count() })
    .from(cronJobsTable)
    .where(
      targetKind === "app"
        ? eq(cronJobsTable.appId, targetId)
        : eq(cronJobsTable.databaseId, targetId),
    );
  if (Number(existing) >= MAX_JOBS_PER_TARGET)
    throw userError("crons.tooMany", { max: MAX_JOBS_PER_TARGET });
  const now = nowIso();
  const id = newId("cron");

  try {
    await getDb().transaction(async (tx) => {
      await tx.insert(cronJobsTable).values({
        id,
        teamId,
        targetKind,
        appId: targetKind === "app" ? targetId : null,
        databaseId: targetKind === "database" ? targetId : null,
        name: patch.name!,
        schedule: patch.schedule!,
        command: patch.command!,
        description: patch.description ?? "",
        service: patch.service ?? null,
        timezone: patch.timezone ?? "UTC",
        shell: patch.shell ?? "sh",
        enabled: patch.enabled ?? true,
        timeoutSeconds: patch.timeoutSeconds ?? 3600,
        maxAttempts: patch.maxAttempts ?? 1,
        overlap: patch.overlap ?? "skip",
        keepRuns: patch.keepRuns ?? 50,
        workdir: patch.workdir ?? null,
        user: patch.user ?? null,
        createdByUserId: user?.id ?? null,
        createdByExtension: currentExtension(),
        createdAt: now,
        updatedAt: now,
      });
      await writeEnv(tx, id, env);
    });
  } catch (e) {
    throw nameClash(e, patch.name);
  }
  await recordActivity(
    "cron",
    activityText("crons.created", { name: patch.name! }),
    actor,
    targetKind === "app" ? targetId : null,
    teamId,
    null,
    targetKind === "database" ? targetId : null,
  );
  return (await oneJob(id))!;
}

function nameClash(e: unknown, name: string | undefined): unknown {
  return /cron_jobs_(app|database)_name_uq/.test(errorChainText(e))
    ? userError("crons.nameTaken", { name: String(name) })
    : e;
}

function errorChainText(e: unknown): string {
  const parts: string[] = [];
  let cur: unknown = e;
  for (let i = 0; i < 5 && cur; i++) {
    parts.push(String(cur));
    cur = (cur as { cause?: unknown }).cause;
  }
  return parts.join(" ");
}

export async function updateCronJob(
  jobId: string,
  input: CronJobInput,
): Promise<CronJobDTO> {
  const { job, teamId, app } = await gateJob(jobId);
  const actor = await actorName();
  assertServiceInTarget(input.service?.trim(), app);
  const patch = buildPatch(input, job);
  await assertRunAsAllowed(app, patch.user ?? job.user);
  const env = input.env !== undefined ? validateEnv(input.env) : undefined;
  if (Object.keys(patch).length > 0 || env !== undefined) {
    patch.updatedAt = nowIso();
    await getDb().transaction(async (tx) => {
      const rows = await tx
        .update(cronJobsTable)
        .set(patch)
        .where(
          and(eq(cronJobsTable.id, jobId), eq(cronJobsTable.teamId, teamId)),
        )
        .returning({ id: cronJobsTable.id })
        .catch((e) => {
          throw nameClash(e, patch.name);
        });
      if (rows.length === 0) throw userError("crons.notFound");
      if (env !== undefined) await writeEnv(tx, jobId, env);
    });
  }
  await recordActivity(
    "cron",
    activityText("crons.updated", { name: patch.name ?? job.name }),
    actor,
    job.appId,
    teamId,
    null,
    job.databaseId,
  );
  return (await oneJob(jobId))!;
}

export async function deleteCronJob(jobId: string): Promise<void> {
  const { job, teamId } = await gateJob(jobId);
  const actor = await actorName();
  await stopRunsOf(jobId, actor);
  const rows = await getDb()
    .delete(cronJobsTable)
    .where(and(eq(cronJobsTable.id, jobId), eq(cronJobsTable.teamId, teamId)))
    .returning({ id: cronJobsTable.id });
  if (rows.length === 0) throw userError("crons.notFound");
  await recordActivity(
    "cron",
    activityText("crons.deleted", { name: job.name }),
    actor,
    job.appId,
    teamId,
    null,
    job.databaseId,
  );
}
