import "server-only";

import { eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  sharedEnvVars as varsTable,
  sharedEnvVarTargets as targetsTable,
  sharedEnvVarEnvironments as envJunction,
  sharedEnvVarProjects as projJunction,
  sharedEnvVarApps as appJunction,
  sharedEnvVarTeams as teamJunction,
} from "../../db/schema/control-plane/env-vars";
import type { EnvTarget, SharedVar } from "../../types/env";

// A shared variable belongs to one team and is seen by that team only (ADR-0051).
export function visibleTo(teamId: string) {
  return eq(varsTable.teamId, teamId);
}

export async function loadVisibleToTeam(teamId: string): Promise<SharedVar[]> {
  return stitch(
    await getDb().select().from(varsTable).where(visibleTo(teamId)),
  );
}

type VisibleVar = { id: string; valueEnc: string; type: string };

export async function visibleSharedVarsByKey(
  teamId: string,
): Promise<Map<string, VisibleVar[]>> {
  const rows = await getDb()
    .select({
      id: varsTable.id,
      key: varsTable.key,
      valueEnc: varsTable.valueEnc,
      type: varsTable.type,
    })
    .from(varsTable)
    .where(visibleTo(teamId));
  const out = new Map<string, VisibleVar[]>();
  for (const { key, ...r } of rows) out.set(key, [...(out.get(key) ?? []), r]);
  return out;
}

async function stitch(
  rows: (typeof varsTable.$inferSelect)[],
): Promise<SharedVar[]> {
  const db = getDb();
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [targets, envs, projs, apps, teams] = await Promise.all([
    db.select().from(targetsTable).where(inArray(targetsTable.varId, ids)),
    db.select().from(envJunction).where(inArray(envJunction.varId, ids)),
    db.select().from(projJunction).where(inArray(projJunction.varId, ids)),
    db.select().from(appJunction).where(inArray(appJunction.varId, ids)),
    db.select().from(teamJunction).where(inArray(teamJunction.varId, ids)),
  ]);
  const group = <T, V>(list: T[], key: (t: T) => string, val: (t: T) => V) => {
    const m = new Map<string, V[]>();
    for (const item of list) {
      const k = key(item);
      const arr = m.get(k) ?? [];
      arr.push(val(item));
      m.set(k, arr);
    }
    return m;
  };
  const targetsBy = group(
    targets,
    (t) => t.varId,
    (t) => t.target as EnvTarget,
  );
  const envsBy = group(
    envs,
    (e) => e.varId,
    (e) => e.environmentId,
  );
  const projsBy = group(
    projs,
    (p) => p.varId,
    (p) => p.projectId,
  );
  const appsBy = group(
    apps,
    (a) => a.varId,
    (a) => a.appId,
  );
  const teamWide = new Set(teams.map((t) => t.varId));
  return rows.map((r) => ({
    id: r.id,
    teamId: r.teamId,
    key: r.key,
    valueEnc: r.valueEnc,
    type: r.type as "plain" | "secret",
    note: r.note,
    teamWide: teamWide.has(r.id),
    environmentIds: envsBy.get(r.id) ?? [],
    projectIds: projsBy.get(r.id) ?? [],
    appIds: appsBy.get(r.id) ?? [],
    targets: targetsBy.get(r.id) ?? [],
    createdByUserId: r.createdByUserId,
    updatedByUserId: r.updatedByUserId,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}

export async function appPlacement(appId: string): Promise<{
  projectId: string | null;
  environmentId: string | null;
}> {
  const app = (
    await getDb()
      .select({
        projectId: appsTable.projectId,
        environmentId: appsTable.environmentId,
      })
      .from(appsTable)
      .where(eq(appsTable.id, appId))
      .limit(1)
  )[0];
  return {
    projectId: app?.projectId ?? null,
    environmentId: app?.environmentId ?? null,
  };
}

export function reachableFromApp(
  v: {
    appIds: string[];
    projectIds: string[];
    environmentIds: string[];
  },
  app: {
    appId: string;
    projectId: string | null;
    environmentId: string | null;
  },
): boolean {
  return (
    v.appIds.includes(app.appId) ||
    (app.projectId != null && v.projectIds.includes(app.projectId)) ||
    (app.environmentId != null && v.environmentIds.includes(app.environmentId))
  );
}
