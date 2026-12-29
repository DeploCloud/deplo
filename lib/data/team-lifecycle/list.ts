import "server-only";

import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import {
  suspensionRunning,
  teamCeilingCapabilities,
  teams as teamsTable,
} from "../../db/schema/control-plane/identity";
import { teamQuotas } from "../../db/schema/control-plane/quotas";
import { requireInstanceAdmin } from "../../membership";
import { isHostingProfile } from "../hosting/profile";
import { heldByCopy } from "./closure";
import { stillSuspended } from "./running";
import { quotaOfRow, type TeamQuota } from "../quotas/quota";
import { teamAvatarUrl } from "../../avatar";
import type { AppStatus } from "../../types/app";
import { ALL_CAPABILITIES, type Capability } from "../../types/identity";

export interface InstanceTeamDTO {
  id: string;
  name: string;
  slug: string;
  avatarUrl: string | null;
  /** Null when the founder's account is gone. */
  ownerUserId: string | null;
  memberCount: number;
  appCount: number;
  databaseCount: number;
  suspendedAt: string | null;
  suspendedReason: string | null;
  suspendedPayUrl: string | null;
  closesAt: string | null;
  /** Decided before this Deplo was copied: it never runs here, so `closesAt` is no real date. */
  closureHeld: boolean;
  /** Null when the team has no ceiling. */
  ceiling: Capability[] | null;
  /** Null when the team has no plan. */
  quota: TeamQuota | null;
  /** Deleted with its last App: a team provisioned for its Apps alone. */
  deleteWhenEmpty: boolean;
  /** Its Apps may send mail on port 25. */
  smtpOpen: boolean;
  /** What a suspension could not stop yet, its Apps' included; the lifecycle sweep keeps trying. */
  pendingStops: string[];
}

export interface InstanceAppDTO {
  id: string;
  name: string;
  slug: string;
  productionUrl: string | null;
  serverId: string;
  status: AppStatus;
  suspendedAt: string | null;
  suspendedReason: string | null;
  suspendedPayUrl: string | null;
  closesAt: string | null;
  /** Decided before this Deplo was copied: it never runs here, so `closesAt` is no real date. */
  closureHeld: boolean;
  pendingStops: string[];
}

// What is still running though suspended, with the App it belongs to.
async function pendingStops(teamId?: string) {
  const rows = await getDb()
    .select({
      teamId: suspensionRunning.teamId,
      appId: suspensionRunning.appId,
      kind: suspensionRunning.kind,
      id: suspensionRunning.id,
      app: appsTable.name,
      database: databasesTable.name,
      preview: appPreviewsTable.deployKey,
      previewApp: appPreviewsTable.appId,
    })
    .from(suspensionRunning)
    .leftJoin(
      appsTable,
      and(
        eq(suspensionRunning.kind, "app"),
        eq(appsTable.id, suspensionRunning.id),
      ),
    )
    .leftJoin(
      databasesTable,
      and(
        eq(suspensionRunning.kind, "database"),
        eq(databasesTable.id, suspensionRunning.id),
      ),
    )
    .leftJoin(
      appPreviewsTable,
      and(
        eq(suspensionRunning.kind, "preview"),
        eq(appPreviewsTable.id, suspensionRunning.id),
      ),
    )
    .where(
      and(
        isNotNull(suspensionRunning.stopError),
        stillSuspended,
        teamId ? eq(suspensionRunning.teamId, teamId) : undefined,
      ),
    );
  return rows.map((r) => ({
    teamId: r.teamId,
    appId:
      r.appId ??
      (r.kind === "app" ? r.id : r.kind === "preview" ? r.previewApp : null),
    name: r.app ?? r.database ?? r.preview ?? r.id,
  }));
}

/** Every team on the instance with its state, for staff who see, suspend or limit teams. */
export async function listInstanceTeams(): Promise<InstanceTeamDTO[]> {
  await requireInstanceAdmin();
  return readInstanceTeams();
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function readInstanceTeams(
  only: { teamId?: string; limit?: number; offset?: number } = {},
): Promise<InstanceTeamDTO[]> {
  const db = getDb();
  const query = db
    .select({
      id: teamsTable.id,
      name: teamsTable.name,
      slug: teamsTable.slug,
      image: teamsTable.image,
      ownerUserId: teamsTable.founderUserId,
      suspendedAt: teamsTable.suspendedAt,
      suspendedReason: teamsTable.suspendedReason,
      suspendedPayUrl: teamsTable.suspendedPayUrl,
      closesAt: teamsTable.terminateAfter,
      closingSince: teamsTable.closingSince,
      deleteWhenEmpty: teamsTable.deleteWhenEmpty,
      smtpOpen: teamsTable.smtpOpen,
      memberCount: sql<number>`(select count(*)::int from memberships m where m.team_id = "teams"."id")`,
      appCount: sql<number>`(select count(*)::int from apps a where a.team_id = "teams"."id")`,
      databaseCount: sql<number>`(select count(*)::int from databases d where d.team_id = "teams"."id")`,
      limited: sql<boolean>`exists (select 1 from team_ceilings c where c.team_id = "teams"."id")`,
    })
    .from(teamsTable)
    .where(only.teamId ? eq(teamsTable.id, only.teamId) : undefined)
    .orderBy(asc(teamsTable.name), asc(teamsTable.id))
    .offset(only.offset ?? 0)
    .$dynamic();
  const rows = await (only.limit ? query.limit(only.limit) : query);
  const ids = rows.map((r) => r.id);
  const caps = await db
    .select({
      teamId: teamCeilingCapabilities.teamId,
      capability: teamCeilingCapabilities.capability,
    })
    .from(teamCeilingCapabilities)
    .where(inArray(teamCeilingCapabilities.teamId, ids));
  const byTeam = new Map<string, Set<string>>();
  for (const c of caps)
    byTeam.set(c.teamId, (byTeam.get(c.teamId) ?? new Set()).add(c.capability));
  const pending = await pendingStops(only.teamId);
  const hosting = await isHostingProfile();
  const quotas = new Map(
    (
      await db.select().from(teamQuotas).where(inArray(teamQuotas.teamId, ids))
    ).map((q) => [q.teamId, quotaOfRow(q, hosting)]),
  );
  const held = await heldByCopy();
  return rows.map(({ image, limited, closingSince, ...r }) => ({
    ...r,
    closureHeld: r.closesAt !== null && held(closingSince),
    avatarUrl: teamAvatarUrl(image),
    quota: quotas.get(r.id) ?? null,
    pendingStops: pending.filter((p) => p.teamId === r.id).map((p) => p.name),
    ceiling: limited
      ? ALL_CAPABILITIES.filter((c) => c === "view" || byTeam.get(r.id)?.has(c))
      : null,
  }));
}

/** A team's Apps with their state, for staff who suspend or close one App. */
export async function listInstanceTeamApps(
  teamId: string,
): Promise<InstanceAppDTO[]> {
  await requireInstanceAdmin();
  return readInstanceTeamApps(teamId);
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function readInstanceTeamApps(
  teamId: string,
): Promise<InstanceAppDTO[]> {
  const [rows, pending, held] = await Promise.all([
    getDb()
      .select({
        id: appsTable.id,
        name: appsTable.name,
        slug: appsTable.slug,
        productionUrl: appsTable.productionUrl,
        serverId: appsTable.serverId,
        status: appsTable.status,
        suspendedAt: appsTable.suspendedAt,
        suspendedReason: appsTable.suspendedReason,
        suspendedPayUrl: appsTable.suspendedPayUrl,
        closesAt: appsTable.terminateAfter,
        closingSince: appsTable.closingSince,
      })
      .from(appsTable)
      .where(eq(appsTable.teamId, teamId))
      .orderBy(asc(appsTable.name)),
    pendingStops(teamId),
    heldByCopy(),
  ]);
  return rows.map(({ closingSince, ...a }) => ({
    ...a,
    closureHeld: a.closesAt !== null && held(closingSince),
    status: a.status as AppStatus,
    pendingStops: pending.filter((p) => p.appId === a.id).map((p) => p.name),
  }));
}
