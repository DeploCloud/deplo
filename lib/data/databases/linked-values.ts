import "server-only";

import { eq, inArray } from "drizzle-orm";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  decryptSecretOrThrow,
  encryptSecret,
  tryDecryptSecret,
} from "../../crypto";
import { reachesWholeTeam, requireActiveTeamId } from "../../membership";
import {
  databaseReach,
  reachable,
  reachHint,
  unreachableMessage,
} from "../../databases/link";
import { linkedConnectionString } from "../../deploy/database-compose";
import { mentionsHost } from "./usage";
import type { DatabaseType } from "../../types/database";
import type { EnvDatabaseRef, EnvTarget, EnvVar } from "../../types/env";
import {
  appPlacement,
  environmentPlace,
  placedDatabases,
  placeOf,
} from "./link-placement";

// What the variable holds, which carries the scheme its app reads (inSchemeOf).
export function written(v: { valueEnc: string } | undefined): string {
  const value = v ? tryDecryptSecret(v.valueEnc) : null;
  return value?.ok ? value.value : "";
}

// The connected database of each variable, and the one a hand-written value names by host.
export async function envDatabaseRefs(
  appId: string,
  vars: EnvVar[],
): Promise<{
  connected: Map<string, EnvDatabaseRef>;
  detected: Map<string, EnvDatabaseRef>;
  // The value a connected variable resolves to now, for showing a plain one.
  live: Map<string, string>;
}> {
  const connected = new Map<string, EnvDatabaseRef>();
  const detected = new Map<string, EnvDatabaseRef>();
  const live = new Map<string, string>();
  if (vars.length === 0 || !(await reachesWholeTeam()))
    return { connected, detected, live };
  const teamId = await requireActiveTeamId();
  const [app, dbs] = await Promise.all([
    appPlacement(appId, teamId),
    placedDatabases().where(eq(databasesTable.teamId, teamId)),
  ]);
  if (!app || dbs.length === 0) return { connected, detected, live };
  const refs = new Map(
    dbs.map((d) => [
      d.id,
      {
        id: d.id,
        name: d.name,
        type: d.type as DatabaseType,
        logo: d.logo,
        reachable: reachable(databaseReach(app, d)),
        hint: reachHint(app, {
          ...d,
          place: placeOf(d.projectName, d.envName),
        }),
      },
    ]),
  );
  for (const v of vars) {
    if (v.databaseId) {
      const ref = refs.get(v.databaseId);
      const db = dbs.find((d) => d.id === v.databaseId);
      if (!ref || !db) continue;
      connected.set(v.id, ref);
      const stored = tryDecryptSecret(db.connectionStringEnc);
      const reach = databaseReach(app, db);
      if (stored.ok && reachable(reach))
        live.set(
          v.id,
          linkedConnectionString(
            { ...db, type: db.type as DatabaseType },
            stored.value,
            reach,
            written(v),
          ),
        );
      continue;
    }
    const value = tryDecryptSecret(v.valueEnc);
    if (!value.ok) continue;
    const hit = dbs.find((d) => mentionsHost(value.value, d.host));
    if (hit) detected.set(v.id, refs.get(hit.id)!);
  }
  return { connected, detected, live };
}

// Re-derived at every deploy, so a rotated password or a new exposure needs no re-connect.
export async function withLinkedValues(
  appId: string,
  vars: EnvVar[],
  target: EnvTarget | "any",
  forBuild = false,
): Promise<{ vars: EnvVar[]; unreachable: string[] }> {
  const wanted = (v: EnvVar) => target === "any" || v.targets.includes(target);
  const linked = vars.filter((v) => v.databaseId && wanted(v));
  if (linked.length === 0) return { vars, unreachable: [] };
  const [[app], dbs] = await Promise.all([
    getDb()
      .select({
        name: appsTable.name,
        teamId: appsTable.teamId,
        environmentId: appsTable.environmentId,
        serverId: appsTable.serverId,
      })
      .from(appsTable)
      .where(eq(appsTable.id, appId))
      .limit(1),
    getDb()
      .select()
      .from(databasesTable)
      .where(
        inArray(
          databasesTable.id,
          linked.map((v) => v.databaseId!),
        ),
      ),
  ]);
  const byId = new Map(dbs.map((d) => [d.id, d] as const));
  const cutOff: { key: string; db: (typeof dbs)[number] }[] = [];
  const resolved = vars.map((v) => {
    const db = v.databaseId ? byId.get(v.databaseId) : undefined;
    if (!db || !app || !wanted(v)) return v;
    const reach = databaseReach(app, db);
    if (!reachable(reach)) {
      cutOff.push({ key: v.key, db });
      return v;
    }
    const stored = decryptSecretOrThrow(
      db.connectionStringEnc,
      `The password of ${db.name}`,
    );
    // A build runs off the app's network, where only an exposed database answers.
    const at =
      forBuild && db.exposedPublicly && db.exposedPort != null
        ? "public"
        : reach;
    return {
      ...v,
      valueEnc: encryptSecret(
        linkedConnectionString(
          { ...db, type: db.type as DatabaseType },
          stored,
          at,
          written(v),
        ),
      ),
    };
  });
  if (cutOff.length === 0 || !app) return { vars: resolved, unreachable: [] };
  const appSide = { ...app, place: await environmentPlace(app.environmentId) };
  const unreachable = await Promise.all(
    cutOff.map(async ({ key, db }) =>
      unreachableMessage(key, appSide, {
        ...db,
        place: await environmentPlace(db.environmentId),
      }),
    ),
  );
  return { vars: resolved, unreachable };
}
