import "server-only";

import type { Manifest } from "@deplocloud/sdk/manifest";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { brandName } from "../branding/current";
import { getDb } from "../db/client";
import {
  extensionDecisions as steps,
  extensionInstallations as installations,
  extensionRuns as runs,
} from "../db/schema/control-plane/extensions";
import { experimentalFeaturesOn } from "./experimental-features/settings";
import { assetUrl } from "../extensions/files";
import { activityText, type ActivityKey } from "../i18n/activity-text";
import {
  hasCapability,
  isInstanceAdmin,
  requireActiveTeamId,
} from "../membership";
import type { Activity, ActivityRunStep } from "../types/activity";
import { ACTOR_SYSTEM, type ActivityFilter } from "./activity";
import {
  pickedResources,
  inScopedApps,
  outsideHiddenFolders,
} from "./activity-scope";
import { authorOf, loadUserIdentities } from "./user-identity";

// The steps this reader sees: their team's, on what their role reaches; or, for an instance admin, those with no team.
async function visibleSteps(
  teamId: string,
  instance: boolean,
): Promise<{ where: SQL; scoped: boolean }> {
  const apps = await inScopedApps();
  return {
    where: and(
      instance ? isNull(steps.teamId) : eq(steps.teamId, teamId),
      apps?.(steps.target),
      (await outsideHiddenFolders(teamId))?.(steps.target),
    )!,
    scoped: apps !== undefined,
  };
}

// A run is seen through its steps; one that failed before any is seen where it was triggered.
async function runWhere(teamId: string, f: ActivityFilter): Promise<SQL> {
  const instance = f.instance === true;
  const visible = await visibleSteps(teamId, instance);
  const picked = f.resourceIds?.length
    ? pickedResources(teamId, f.resourceIds)
    : undefined;
  const ofRun = eq(steps.runId, runs.id);
  const one = getDb()
    .select({ one: sql`1` })
    .from(steps);
  const through = exists(
    one.where(
      and(
        ofRun,
        visible.where,
        picked &&
          or(
            inArray(steps.target, picked.apps),
            inArray(steps.target, picked.databases),
          ),
      ),
    ),
  );
  const failedFirst = and(
    isNotNull(runs.failure),
    instance ? isNull(runs.teamId) : eq(runs.teamId, teamId),
    notExists(
      getDb()
        .select({ one: sql`1` })
        .from(steps)
        .where(ofRun),
    ),
  );
  const people = f.actorUserIds?.filter((id) => id !== ACTOR_SYSTEM) ?? [];
  return and(
    visible.scoped || picked ? through : or(through, failedFirst),
    f.actorUserIds?.length
      ? or(
          people.length ? inArray(runs.triggeredByUser, people) : undefined,
          f.actorUserIds.includes(ACTOR_SYSTEM)
            ? isNull(runs.triggeredByUser)
            : undefined,
        )
      : undefined,
    f.extensions?.length
      ? inArray(
          runs.installationId,
          getDb()
            .select({ id: installations.id })
            .from(installations)
            .where(inArray(installations.slug, f.extensions)),
        )
      : undefined,
    f.from ? gte(runs.startedAt, f.from) : undefined,
    f.to ? lt(runs.startedAt, f.to) : undefined,
    f.cursor &&
      sql`(${runs.startedAt}, -${runs.seq}) < (${f.cursor.createdAt}::timestamptz, ${f.cursor.seq}::bigint)`,
  )!;
}

const DEPLO_RUNS: Record<string, ActivityKey> = {
  install: "extensions.install",
  update: "extensions.update",
  uninstall: "extensions.uninstall",
};

function runText(trigger: string, action: string, name: string | null) {
  if (trigger === "install")
    return name
      ? activityText(DEPLO_RUNS[action] ?? "extensions.install", { name })
      : activityText("extensions.leftover");
  return activityText(
    `extensions.${trigger as "ui" | "cron" | "event" | "webhook"}`,
    { action },
  );
}

/** Extension runs as Activity entries, newest first; their `seq` is negative, so one cursor pages both. */
export async function listRunEntries(
  teamId: string,
  limit: number,
  filter: ActivityFilter,
): Promise<Activity[]> {
  const rows = await getDb()
    .select({ run: runs, installation: installations })
    .from(runs)
    .leftJoin(installations, eq(installations.id, runs.installationId))
    .where(await runWhere(teamId, filter))
    .orderBy(desc(runs.startedAt), asc(runs.seq))
    .limit(limit);
  const [authors, admin, apps, icons] = await Promise.all([
    loadUserIdentities(rows.map((r) => r.run.triggeredByUser)),
    isInstanceAdmin(),
    inScopedApps(),
    experimentalFeaturesOn(),
  ]);
  return rows.map(({ run, installation }) => {
    const m = installation?.manifest as Manifest | undefined;
    const name = installation && (m?.name ?? installation.slug);
    const text = runText(run.trigger, run.mainAction, name);
    const actorUser = authorOf(run.triggeredByUser, authors);
    const own = run.trigger === "install";
    return {
      id: run.id,
      seq: -run.seq,
      teamId: filter.instance ? null : teamId,
      type: "extension",
      message: text.english,
      messageKey: text.key,
      params: text.params,
      mentionAt: null,
      actor: own
        ? brandName()
        : run.triggeredByUser
          ? (actorUser?.name ?? "Deleted user")
          : name!,
      actorUserId: run.triggeredByUser,
      actorUser,
      actorProvider: null,
      actorExtension: installation?.slug ?? null,
      appId: null,
      databaseId: null,
      createdAt: run.startedAt,
      run: {
        trigger: run.trigger,
        action: run.mainAction,
        extensionName: name,
        iconUrl:
          icons && installation?.status === "active" && m?.ui?.icon
            ? assetUrl(installation.id, m.version, m.ui.icon)
            : null,
        failure: run.failure,
        // An error may name what this reader can't see: another team's, or one outside their role.
        error: admin || (run.teamId === teamId && !apps) ? run.error : null,
      },
    };
  });
}

/** The steps of one run this reader sees, in order; none for a run they can't see. */
export async function listRunSteps(
  runId: string,
  instance = false,
): Promise<ActivityRunStep[]> {
  const teamId = await requireActiveTeamId();
  if (!(await hasCapability("view_activity"))) return [];
  if (instance && !(await isInstanceAdmin())) return [];
  const { where } = await visibleSteps(teamId, instance);
  return getDb()
    .select({
      id: steps.id,
      action: steps.action,
      target: steps.target,
      allowed: sql<boolean>`${steps.decision} = 'allow'`,
      reason: steps.reason,
      createdAt: steps.createdAt,
    })
    .from(steps)
    .where(and(eq(steps.runId, runId), where))
    .orderBy(asc(steps.seq));
}

export async function countRuns(
  teamId: string,
  filter: ActivityFilter,
): Promise<{ actorUserId: string; count: number }[]> {
  const actor = sql<string>`coalesce(${runs.triggeredByUser}, ${ACTOR_SYSTEM})`;
  return getDb()
    .select({ actorUserId: actor, count: sql<number>`count(*)::int` })
    .from(runs)
    .where(await runWhere(teamId, filter))
    .groupBy(sql`1`);
}

/** The extensions this reader finds in Activity, removed ones included. */
export async function listActivityExtensions(): Promise<
  { slug: string; name: string }[]
> {
  const teamId = await requireActiveTeamId();
  if (!(await hasCapability("view_activity"))) return [];
  const seen = or(
    await runWhere(teamId, {}),
    (await isInstanceAdmin())
      ? await runWhere(teamId, { instance: true })
      : undefined,
  );
  const rows = await getDb()
    .select({ slug: installations.slug, manifest: installations.manifest })
    .from(installations)
    .where(
      exists(
        getDb()
          .select({ one: sql`1` })
          .from(runs)
          .where(and(eq(runs.installationId, installations.id), seen)),
      ),
    )
    .orderBy(asc(installations.installedAt));
  // Reinstalled, an extension keeps its slug: the last name it had.
  return [
    ...new Map(
      rows.map((r) => [r.slug, (r.manifest as Manifest).name ?? r.slug]),
    ),
  ]
    .map(([slug, name]) => ({ slug, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
