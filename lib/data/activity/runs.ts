import "server-only";

import { type Manifest, readAction } from "@deplocloud/sdk/manifest";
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

import { brandName } from "../../branding/current";
import { getDb } from "../../db/client";
import { activities } from "../../db/schema/control-plane/activity";
import {
  extensionDecisions as steps,
  extensionInstallations as installations,
  extensionRuns as runs,
} from "../../db/schema/control-plane/extensions";
import { betaFeatureOn } from "../beta-features/settings";
import { assetUrl } from "../../extensions/files";
import { extensionMessages, localizeManifest } from "../../extensions/locales";
import { activityText, type ActivityKey } from "../../i18n/activity-text";
import {
  hasCapability,
  isInstanceAdmin,
  requireActiveTeamId,
} from "../../membership";
import type { Activity, ActivityRunStep } from "../../types/activity";
import { ACTOR_SYSTEM, type ActivityFilter } from "./index";
import { pickedResources, inScopedApps, outsideHiddenFolders } from "./scope";
import { authorOf, loadUserIdentities } from "../users/identity";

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
  // A step may name a deployment or a domain: what the run changed says whose app it was.
  const byChange = exists(
    getDb()
      .select({ one: sql`1` })
      .from(activities)
      .where(
        and(
          eq(activities.runId, runs.id),
          instance ? isNull(activities.teamId) : eq(activities.teamId, teamId),
          (await inScopedApps())?.(activities.appId),
          (await outsideHiddenFolders(teamId))?.(activities.appId),
          picked &&
            or(
              inArray(activities.appId, picked.apps),
              inArray(activities.databaseId, picked.databases),
            ),
        ),
      ),
  );
  const seen = or(through, byChange);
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
    visible.scoped || picked ? seen : or(seen, failedFirst),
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

const shownManifest = async (
  i: typeof installations.$inferSelect,
  lang: string,
) =>
  localizeManifest(i.manifest as Manifest, await extensionMessages(i.id, lang));

const permissionOf = (m: Manifest, action: string) =>
  m.actions?.[action] && readAction(m.actions[action]).permission;

const labelOf = (
  m: Manifest | null | undefined,
  trigger: string,
  action: string,
) =>
  (trigger === "webhook"
    ? m?.webhooks?.find((w) => w.id === action)
    : m?.user_permissions?.find((p) => p.name === permissionOf(m, action))
  )?.label ?? null;

/** Extension runs as Activity entries, newest first; their `seq` is negative, so one cursor pages both. */
export async function listRunEntries(
  teamId: string,
  limit: number,
  filter: ActivityFilter,
): Promise<Activity[]> {
  const rows = await getDb()
    .select({
      run: runs,
      installation: installations,
      denied: sql<boolean>`${exists(
        getDb()
          .select({ one: sql`1` })
          .from(steps)
          .where(
            and(
              eq(steps.runId, runs.id),
              eq(steps.action, runs.mainAction),
              eq(steps.decision, "deny"),
            ),
          ),
      )}`,
    })
    .from(runs)
    .leftJoin(installations, eq(installations.id, runs.installationId))
    .where(await runWhere(teamId, filter))
    .orderBy(desc(runs.startedAt), asc(runs.seq))
    .limit(limit);
  const [authors, admin, apps, icons] = await Promise.all([
    loadUserIdentities(rows.map((r) => r.run.triggeredByUser)),
    isInstanceAdmin(),
    inScopedApps(),
    betaFeatureOn("extensions"),
  ]);
  // One installation answers for most of the page: its package is read once.
  const shown = new Map(
    await Promise.all(
      [...new Map(rows.map((r) => [r.installation?.id, r.installation]))].map(
        async ([id, i]) =>
          [id, i && (await shownManifest(i, filter.lang ?? "en"))] as const,
      ),
    ),
  );
  return rows.map(({ run, installation, denied }) => {
    const m = shown.get(installation?.id);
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
      runId: null,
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
        denied,
        failure: run.failure,
        // An error may name what this reader can't see: another team's, or one outside their role.
        error: admin || (run.teamId === teamId && !apps) ? run.error : null,
        label: labelOf(m, run.trigger, run.mainAction),
        changes: [],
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
export async function listActivityExtensions(
  lang: string,
): Promise<{ slug: string; name: string }[]> {
  const teamId = await requireActiveTeamId();
  if (!(await hasCapability("view_activity"))) return [];
  const seen = or(
    await runWhere(teamId, {}),
    (await isInstanceAdmin())
      ? await runWhere(teamId, { instance: true })
      : undefined,
  );
  const rows = await getDb()
    .select()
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
  const latest = [...new Map(rows.map((r) => [r.slug, r])).values()];
  const names = await Promise.all(
    latest.map(async (r) => ({
      slug: r.slug,
      name: (await shownManifest(r, lang)).name ?? r.slug,
    })),
  );
  return names.sort((a, b) => a.name.localeCompare(b.name));
}
