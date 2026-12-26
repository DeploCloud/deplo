import "server-only";

import { publishTeamChanged } from "../graphql/pubsub";

import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { getDb } from "../db/client";
import {
  activities as activitiesTable,
  activityParams as activityParamsTable,
} from "../db/schema/control-plane/activity";
import { countRuns, listRunEntries } from "./activity-runs";
import {
  pickedResources,
  inScopedApps,
  outsideHiddenFolders,
} from "./activity-scope";
import { assembleActivity, activityToRow } from "./infra-rows";
import { authorOf, loadUserIdentities } from "./user-identity";
import { getCurrentUser } from "../auth/current-user";
import { newId, nowIso } from "../ids";
import { userError } from "../i18n/user-error";
import {
  ActivityText,
  activityText,
  localizeActivityText,
  translateActivity,
} from "../i18n/activity-text";
import { DEFAULT_LOCALE, type Locale } from "../i18n/locales";
import {
  decodeActivityParams,
  encodeActivityParams,
  type ActivityParamRow,
} from "./activity-params";
import {
  hasCapability,
  isInstanceAdmin,
  requireActiveTeamId,
} from "../membership";
import { instanceActor, currentIdentity } from "../auth/request-context";
import { dispatchAlert } from "../notify/dispatch";
import { notifyText } from "../notify/text";
import type { Activity, ActivityType } from "../types/activity";
import { PRODUCT, brandName } from "../branding/current";
import type { VarAuthor } from "../types/identity";
import type { AlertKey } from "../types/notification";

export const ACTOR_SYSTEM = "system";

export interface ActivityFilter {
  actorUserIds?: string[];
  types?: ActivityType[];
  from?: string;
  to?: string;
  resourceIds?: string[];
  // Slugs, removed extensions included.
  extensions?: string[];
  // Only what happened with no team, for an instance admin.
  instance?: boolean;
  // Extension runs beside the log's own entries.
  runs?: boolean;
  cursor?: { createdAt: string; seq: number };
}

export async function listActivity(
  limit = 20,
  filter: ActivityFilter = {},
): Promise<Activity[]> {
  const cursor = filter.cursor && {
    ...filter.cursor,
    createdAt: isoDate(filter.cursor.createdAt, "cursor"),
  };
  return queryActivity(Math.min(Math.max(1, limit), 200), {
    ...filter,
    from: filter.from && isoDate(filter.from, "from"),
    to: filter.to && isoDate(filter.to, "to"),
    cursor,
  });
}

const ISO_DATE =
  /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)?)?$/;

// An API caller's date reaches SQL as a timestamptz: check it here so a typo is an answer, not a 500.
function isoDate(value: string, what: "cursor" | "from" | "to"): string {
  if (!ISO_DATE.test(value) || Number.isNaN(Date.parse(value)))
    throw userError("api.notADate", { what });
  return value;
}

function activityFilterWhere(
  teamId: string,
  f: ActivityFilter,
): (SQL | undefined)[] {
  const out: (SQL | undefined)[] = [];
  if (f.actorUserIds?.length) {
    const people = f.actorUserIds.filter((id) => id !== ACTOR_SYSTEM);
    const alt: SQL[] = [];
    if (people.length) alt.push(inArray(activitiesTable.actorUserId, people));
    if (f.actorUserIds.includes(ACTOR_SYSTEM))
      alt.push(isNull(activitiesTable.actorUserId));
    out.push(alt.length === 1 ? alt[0] : or(...alt)!);
  }
  if (f.types?.length) out.push(inArray(activitiesTable.type, f.types));
  if (f.from) out.push(gte(activitiesTable.createdAt, f.from));
  if (f.to) out.push(lt(activitiesTable.createdAt, f.to));
  if (f.extensions?.length)
    out.push(inArray(activitiesTable.actorExtension, f.extensions));
  if (f.resourceIds?.length) {
    const picked = pickedResources(teamId, f.resourceIds);
    out.push(
      or(
        inArray(activitiesTable.appId, picked.apps),
        inArray(activitiesTable.databaseId, picked.databases),
      )!,
    );
  }
  if (f.cursor)
    out.push(
      sql`(${activitiesTable.createdAt}, ${activitiesTable.seq}) < (${f.cursor.createdAt}::timestamptz, ${f.cursor.seq}::bigint)`,
    );
  return out;
}

async function queryActivity(
  limit: number,
  filter: ActivityFilter,
): Promise<Activity[]> {
  const teamId = await requireActiveTeamId();
  if (!(await mayRead(filter))) return [];
  const runs = withRuns(filter)
    ? await listRunEntries(teamId, limit, filter)
    : [];
  const rows = await getDb()
    .select()
    .from(activitiesTable)
    .where(
      and(
        await teamActivityWhere(teamId, filter.instance),
        ...activityFilterWhere(teamId, filter),
        await scopedActivityWhere(teamId),
      ),
    )
    .orderBy(desc(activitiesTable.createdAt), desc(activitiesTable.seq))
    .limit(limit);
  const [authors, params] = await Promise.all([
    loadUserIdentities(rows.map((r) => r.actorUserId)),
    loadActivityParams(rows.filter((r) => r.messageKey).map((r) => r.id)),
  ]);
  const entries: Activity[] = rows.map((row) => ({
    ...assembleActivity(row),
    // What the platform did on its own was written as "Deplo": it reads as the instance's brand.
    ...(row.actorUserId == null && !row.actorProvider && row.actor === PRODUCT
      ? { actor: brandName() }
      : {}),
    params: decodeActivityParams(params.get(row.id) ?? []),
    actorUser: authorOf(row.actorUserId, authors),
  }));
  if (runs.length === 0) return entries;
  return [...entries, ...runs]
    .sort(
      (a, b) =>
        Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.seq - a.seq,
    )
    .slice(0, limit);
}

async function mayRead(filter: ActivityFilter): Promise<boolean> {
  if (!(await hasCapability("view_activity"))) return false;
  return !filter.instance || (await isInstanceAdmin());
}

async function loadActivityParams(
  ids: string[],
): Promise<Map<string, ActivityParamRow[]>> {
  const byId = new Map<string, ActivityParamRow[]>();
  if (ids.length === 0) return byId;
  const rows = await getDb()
    .select()
    .from(activityParamsTable)
    .where(inArray(activityParamsTable.activityId, ids));
  for (const r of rows) {
    const list = byId.get(r.activityId) ?? [];
    list.push(r);
    byId.set(r.activityId, list);
  }
  return byId;
}

/** The entry in `locale`; one with no key, or a key this release dropped, stays as written. */
export function localizeActivity(a: Activity, locale: Locale): Activity {
  const text =
    a.messageKey && localizeActivityText(locale, a.messageKey, a.params);
  const entry = text ? { ...a, ...text } : a;
  return a.run && a.actorUserId && !a.actorUser
    ? { ...entry, actor: translateActivity(locale, "extensions.deletedUser") }
    : entry;
}

// An instance event (no team) shows in every team, to an instance admin only.
async function teamActivityWhere(
  teamId: string,
  instance = false,
): Promise<SQL> {
  if (instance) return isNull(activitiesTable.teamId);
  const own = eq(activitiesTable.teamId, teamId);
  return (await isInstanceAdmin())
    ? or(own, isNull(activitiesTable.teamId))!
    : own;
}

async function scopedActivityWhere(teamId: string): Promise<SQL | undefined> {
  return and(
    (await inScopedApps())?.(activitiesTable.appId),
    (await outsideHiddenFolders(teamId))?.(activitiesTable.appId),
  );
}

const withRuns = (f: ActivityFilter): boolean =>
  f.runs === true && (!f.types?.length || f.types.includes("extension"));

export async function activityCountsByType(
  filter: ActivityFilter = {},
): Promise<{ type: ActivityType; count: number }[]> {
  const teamId = await requireActiveTeamId();
  if (!(await mayRead(filter))) return [];
  const rows = await getDb()
    .select({
      type: activitiesTable.type,
      count: sql<number>`count(*)::int`.as("count"),
    })
    .from(activitiesTable)
    .where(
      and(
        await teamActivityWhere(teamId, filter.instance),
        ...activityFilterWhere(teamId, { ...filter, cursor: undefined }),
        await scopedActivityWhere(teamId),
      ),
    )
    .groupBy(sql`1`)
    .orderBy(sql`2 desc, 1 asc`);
  const out = rows.map((r) => ({
    type: r.type as ActivityType,
    count: r.count,
  }));
  if (!withRuns(filter)) return out;
  const runs = await countRuns(teamId, { ...filter, cursor: undefined });
  const count = runs.reduce((n, r) => n + r.count, 0);
  return count > 0
    ? [...out, { type: "extension" as const, count }].sort(
        (a, b) => b.count - a.count || a.type.localeCompare(b.type),
      )
    : out;
}

export async function activityCountsByActor(
  filter: ActivityFilter = {},
): Promise<{ actorUserId: string; count: number }[]> {
  const teamId = await requireActiveTeamId();
  if (!(await mayRead(filter))) return [];
  const actor = sql<string>`coalesce(${activitiesTable.actorUserId}, ${ACTOR_SYSTEM})`;
  const rows = await getDb()
    .select({
      actorUserId: actor.as("actor_user_id"),
      count: sql<number>`count(*)::int`.as("count"),
    })
    .from(activitiesTable)
    .where(
      and(
        await teamActivityWhere(teamId, filter.instance),
        ...activityFilterWhere(teamId, { ...filter, cursor: undefined }),
        await scopedActivityWhere(teamId),
      ),
    )
    .groupBy(sql`1`)
    .orderBy(sql`2 desc, 1 asc`);
  if (!withRuns(filter)) return rows;
  const byActor = new Map(rows.map((r) => [r.actorUserId, r.count]));
  for (const r of await countRuns(teamId, { ...filter, cursor: undefined }))
    byActor.set(r.actorUserId, (byActor.get(r.actorUserId) ?? 0) + r.count);
  return [...byActor]
    .map(([actorUserId, count]) => ({ actorUserId, count }))
    .sort(
      (a, b) => b.count - a.count || a.actorUserId.localeCompare(b.actorUserId),
    );
}

export async function listActivityActors(): Promise<
  { value: string; label: string; author: VarAuthor | null }[]
> {
  const teamId = await requireActiveTeamId();
  if (!(await hasCapability("view_activity"))) return [];
  const rows = await getDb()
    .selectDistinct({
      actorUserId: activitiesTable.actorUserId,
      actor: activitiesTable.actor,
    })
    .from(activitiesTable)
    .where(
      and(await teamActivityWhere(teamId), await scopedActivityWhere(teamId)),
    );
  for (const { actorUserId } of await countRuns(teamId, {}))
    rows.push({
      actorUserId: actorUserId === ACTOR_SYSTEM ? null : actorUserId,
      actor: "Deleted user",
    });
  const authors = await loadUserIdentities(rows.map((r) => r.actorUserId));
  const seen = new Set<string>();
  const out: { value: string; label: string; author: VarAuthor | null }[] = [];
  for (const row of rows) {
    const value = row.actorUserId ?? ACTOR_SYSTEM;
    if (seen.has(value)) continue;
    seen.add(value);
    const author = authorOf(row.actorUserId, authors);
    out.push({
      value,
      label: value === ACTOR_SYSTEM ? "System" : (author?.name ?? row.actor),
      author,
    });
  }
  return out.sort((a, b) =>
    a.value === ACTOR_SYSTEM
      ? 1
      : b.value === ACTOR_SYSTEM
        ? -1
        : a.label.localeCompare(b.label),
  );
}

export type ActivityActor = string | { name: string; provider: string };

export async function recordActivity(
  type: ActivityType,
  text: string | ActivityText,
  actor: ActivityActor,
  appId: string | null = null,
  teamId: string | null = null,
  alert: AlertKey | null = null,
  databaseId: string | null = null,
  // Set when the entry says its App or database changed servers: the charts mark it from this, never from the wording.
  opts: { serverChange?: boolean } = {},
): Promise<void> {
  const message = typeof text === "string" ? text : text.english;
  const badge = currentIdentity()?.extension;
  const extension = badge?.slug ?? null;
  const given = typeof actor === "string" ? actor : actor.name;
  // "Anna via hosting" in one string is two columns here, as on any click.
  const name =
    badge?.clicker && given === instanceActor(badge)
      ? badge.clicker.name
      : given;
  const provider = typeof actor === "string" ? null : actor.provider;
  let written = false;
  try {
    let resolved = teamId;
    if (!resolved && appId) {
      const { loadAppGraph } = await import("./app-graph-load");
      resolved = (await loadAppGraph(appId))?.teamId ?? null;
    }
    const activity: Omit<Activity, "seq"> = {
      id: newId("act"),
      teamId: resolved,
      type,
      message,
      messageKey: typeof text === "string" ? null : text.key,
      params: typeof text === "string" ? {} : text.params,
      mentionAt: null,
      actor: name,
      actorUserId: provider ? null : await resolveActorUserId(name),
      actorUser: null,
      actorProvider: provider,
      actorExtension: extension,
      appId,
      databaseId,
      createdAt: nowIso(),
    };
    await insertActivityRow(activity, opts.serverChange === true);
    written = true;
    // An instance event has no team to refresh or alert: its servers alert through dispatchServerAlert.
    if (resolved)
      publishTeamChanged(resolved, "activity", activity.actorUserId);
    await flushDroppedMarker(resolved);
    if (alert && resolved)
      dispatchAlert({
        teamId: resolved,
        key: alert,
        ...alertCopy(text, name, extension),
        path: "/activity",
      });
  } catch (e) {
    if (!written) dropped[DROPPED] = (dropped[DROPPED] ?? 0) + 1;
    console.error("[deplo] recordActivity failed:", e);
  }
}

function alertCopy(
  text: string | ActivityText,
  name: string,
  extension: string | null,
) {
  const copy = (locale: Locale) => ({
    title:
      typeof text === "string"
        ? text
        : translateActivity(locale, text.key, text.params),
    body: extension
      ? notifyText(locale, "activity.byVia", { name, extension })
      : notifyText(locale, "activity.by", { name }),
  });
  return { ...copy(DEFAULT_LOCALE), text: copy };
}

const DROPPED = Symbol.for("deplo.activity.dropped");
const dropped = globalThis as unknown as { [DROPPED]?: number };

async function insertActivityRow(
  activity: Omit<Activity, "seq">,
  serverChange = false,
): Promise<void> {
  const row = { ...activityToRow(activity), serverChange };
  const params = encodeActivityParams(activity.params).map((p) => ({
    ...p,
    activityId: activity.id,
  }));
  const insert = () =>
    getDb().transaction(async (tx) => {
      await tx.insert(activitiesTable).values(row);
      if (params.length) await tx.insert(activityParamsTable).values(params);
    });
  try {
    await insert();
    return;
  } catch (e) {
    console.warn("[deplo] recordActivity insert failed, retrying once:", e);
  }
  await new Promise((r) => setTimeout(r, 150));
  await insert();
}

async function flushDroppedMarker(teamId: string | null): Promise<void> {
  const n = dropped[DROPPED];
  if (!n) return;
  // Taken before the write, so an entry recorded meanwhile does not count them again.
  dropped[DROPPED] = 0;
  try {
    const text = activityText("instance.dropped", { count: n });
    await insertActivityRow({
      id: newId("act"),
      teamId,
      actorUser: null,
      type: "instance",
      message: text.english,
      messageKey: text.key,
      params: text.params,
      mentionAt: null,
      actor: "Deplo",
      actorUserId: null,
      actorProvider: null,
      actorExtension: null,
      appId: null,
      databaseId: null,
      createdAt: nowIso(),
    });
  } catch (e) {
    dropped[DROPPED] = (dropped[DROPPED] ?? 0) + n;
    console.error("[deplo] could not record the dropped-activity marker:", e);
  }
}

export async function resolveActorUserId(
  actor: string,
): Promise<string | null> {
  try {
    const u = await getCurrentUser();
    if (u && (u.name === actor || u.username === actor)) return u.id;
  } catch {}
  const clicker = currentIdentity()?.extension?.clicker;
  return clicker?.name === actor ? clicker.id : null;
}
