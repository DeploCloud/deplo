import "server-only";

import { and, eq, isNotNull, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import { cache, withoutRequestCache } from "@/lib/request-cache";
import { getDb } from "../../db/client";
import { apps } from "../../db/schema/control-plane/apps";
import {
  teamCeilingCapabilities,
  teamCeilings,
  teams,
} from "../../db/schema/control-plane/identity";
import type { Capability } from "../../types/identity";
import { userError } from "../../i18n/user-error";
import { isHostingProfile } from "../hosting/profile";

// DEP-279: what a member keeps in a suspended team - reading, and downloading its backups.
export const SUSPENDED_READS: readonly Capability[] = [
  "view",
  "view_logs",
  "view_metrics",
  "view_activity",
  "reveal_secrets",
  "restore_backups",
];

export interface TeamBounds {
  ceiling: ReadonlySet<Capability> | null;
  suspended: boolean;
  /** Apps suspended on their own, read-only like a suspended team. */
  suspendedApps: ReadonlySet<string>;
  /** Apps in closure: gone for members, like a deleted App. */
  closingApps: ReadonlySet<string>;
}

export const teamBounds = cache(async function teamBounds(
  teamId: string,
): Promise<TeamBounds> {
  const [row] = await getDb()
    .select({
      suspendedAt: teams.suspendedAt,
      ceiling: teamCeilings.teamId,
      suspendedApps: sql<
        string[]
      >`array(select ${apps.id} from ${apps} where ${apps.teamId} = ${teams.id} and ${apps.suspendedAt} is not null)`,
      closingApps: sql<
        string[]
      >`array(select ${apps.id} from ${apps} where ${apps.teamId} = ${teams.id} and ${apps.terminateAfter} is not null)`,
    })
    .from(teams)
    .leftJoin(teamCeilings, eq(teamCeilings.teamId, teams.id))
    .where(eq(teams.id, teamId))
    .limit(1);
  if (!row)
    return {
      ceiling: null,
      suspended: false,
      suspendedApps: new Set(),
      closingApps: new Set(),
    };
  const ceiling = row.ceiling
    ? new Set<Capability>([
        "view",
        ...(
          await getDb()
            .select({ capability: teamCeilingCapabilities.capability })
            .from(teamCeilingCapabilities)
            .where(eq(teamCeilingCapabilities.teamId, teamId))
        ).map((r) => r.capability as Capability),
      ])
    : null;
  return {
    ceiling,
    suspended: row.suspendedAt != null,
    suspendedApps: new Set(row.suspendedApps ?? []),
    closingApps: new Set(row.closingApps ?? []),
  };
});

// Operator, 2026-12-25: a ceiling bounds Deplo's own capabilities; an extension's function permissions pass it.
const passesCeiling = (b: TeamBounds, name: string) =>
  !b.ceiling ||
  name.startsWith("ext.") ||
  (b.ceiling as ReadonlySet<string>).has(name);

/** DEP-279: the team or the App is suspended, so the App takes no action at all. */
export const appReadOnly = (
  b: Pick<TeamBounds, "suspended" | "suspendedApps">,
  appId?: string | null,
) => b.suspended || (!!appId && b.suspendedApps.has(appId));

/** The same, read now: a deploy or a sweep can outlive the request that started it. */
export const isSuspended = async (teamId: string, appId?: string | null) =>
  appReadOnly(await withoutRequestCache(() => teamBounds(teamId)), appId);

/** DEP-278: a member's capabilities, cut to the team's ceiling and, while it or the App is suspended, to reading. */
export function withinBounds<T extends string>(
  caps: T[],
  b: TeamBounds,
  appId?: string | null,
): T[] {
  return caps.filter(
    (c) =>
      passesCeiling(b, c) &&
      (!appReadOnly(b, appId) ||
        (SUSPENDED_READS as readonly string[]).includes(c)),
  );
}

/** The same rule for a query that reads membership_capabilities rows itself. */
export function heldWithinBounds(
  teamId: AnyPgColumn | SQL,
  capability: AnyPgColumn | SQL,
): SQL {
  const reads = sql.join(
    SUSPENDED_READS.map((c) => sql`${c}`),
    sql`, `,
  );
  // Uncorrelated: an unqualified outer column can't bind to a subquery's own table. A closing team holds nothing.
  return sql`((${capability} like 'ext.%'
    or ${teamId} not in (select team_id from team_ceilings)
    or (${teamId}, ${capability}) in (select team_id, capability from team_ceiling_capabilities))
    and (${capability} in (${reads})
    or ${teamId} not in (select id from teams where suspended_at is not null))
    and ${teamId} not in (select id from teams where terminate_after is not null))`;
}

/** Whether the team's bounds, not the member's role, are why `cap` is missing. */
export async function boundsRefusal(
  teamId: string,
  cap: Capability,
  appId?: string | null,
): Promise<"suspended" | "appSuspended" | "notInPlan" | "notAllowed" | null> {
  const b = await teamBounds(teamId);
  if (!SUSPENDED_READS.includes(cap)) {
    if (b.suspended) return "suspended";
    if (appId && b.suspendedApps.has(appId)) return "appSuspended";
  }
  if (b.ceiling && !b.ceiling.has(cap))
    return (await isHostingProfile()) ? "notInPlan" : "notAllowed";
  return null;
}

/** For a write a capability does not name (a restore, a deploy from a hook): refused while the team or App is suspended. */
export async function assertTeamWritable(
  teamId: string,
  appId?: string | null,
): Promise<void> {
  const [row] = await getDb()
    .select({ id: teams.id })
    .from(teams)
    .where(and(eq(teams.id, teamId), isNotNull(teams.suspendedAt)))
    .limit(1);
  if (row) throw userError("teams.suspended.readOnly");
  if (!appId) return;
  const [app] = await getDb()
    .select({ id: apps.id })
    .from(apps)
    .where(and(eq(apps.id, appId), isNotNull(apps.suspendedAt)))
    .limit(1);
  if (app) throw userError("apps.suspended.readOnly");
}
