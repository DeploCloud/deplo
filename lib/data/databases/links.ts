import "server-only";

import { and, eq, isNotNull, isNull, ne, or, type SQL } from "drizzle-orm";
import { getDb } from "../../db/client";
import { currentExtension } from "../../auth/request-context";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { databases as databasesTable } from "../../db/schema/control-plane/databases";
import {
  envVars as envVarsTable,
  envVarTargets as envVarTargetsTable,
} from "../../db/schema/control-plane/env-vars";
import { actorName } from "../../auth/current-user";
import { decryptSecretOrThrow, encryptSecret } from "../../crypto";
import { newId, nowIso } from "../../ids";
import { joinNames } from "../../utils";
import { requireActiveTeamId } from "../../membership";
import { databaseReach, reachable, reachIssue } from "../../databases/link";
import { linkedConnectionString } from "../../deploy/database-compose";
import { recordActivity } from "../activity";
import {
  insertEnvVars,
  appScopeWhere,
  loadEnvVar,
  loadEnvVarsForApp,
} from "../app-graph-load";
import { loadDatabase } from "./rows";
import { markPendingChanges } from "../pending-changes";
import { requireAppCapability } from "../node-access";
import type { EnvTarget, EnvVar } from "../../types/env";
import { translateError, userError } from "../../i18n/user-error";
import { DEFAULT_LOCALE, type Locale } from "../../i18n/locales";
import { activityText } from "../../i18n/activity-text";
import { appPlacement, environmentPlace } from "./link-placement";
import { withLinkedValues, written } from "./linked-values";

const KEY_RE = /^[A-Z_][A-Z0-9_]*$/i;

// A preview runs on its own network and may be a stranger's code: a connection is production-only.
const LINK_TARGETS: EnvTarget[] = ["production"];

// Connecting hands the credentials to the app's code, so it asks for reveal_secrets as well.
export async function connectDatabase(input: {
  appId: string;
  databaseId: string;
  key: string;
}): Promise<void> {
  const { userId, teamId } = await requireAppCapability(
    input.appId,
    "manage_env",
  );
  await requireAppCapability(input.appId, "reveal_secrets");
  const key = input.key.trim();
  if (!KEY_RE.test(key)) throw userError("env.variableNameInvalid");
  const db = await loadDatabase(input.databaseId, teamId, { forRead: true });
  if (!db) throw userError("databases.notFound");
  const app = await appPlacement(input.appId, teamId);
  if (!app) throw userError("apps.notFound");
  const reach = databaseReach(app, db);
  if (!reachable(reach)) {
    const issue = reachIssue(app, {
      ...db,
      place: await environmentPlace(db.environmentId),
    })!;
    throw userError("databases.link.unreachable", {
      key,
      db: db.name,
      hint: (locale) =>
        translateError(locale, `databases.reach.${issue.id}`, issue),
    });
  }
  const stored = decryptSecretOrThrow(
    db.connectionStringEnc,
    "The database password",
  );

  await getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: envVarsTable.id, valueEnc: envVarsTable.valueEnc })
      .from(envVarsTable)
      .where(
        and(eq(envVarsTable.appId, input.appId), eq(envVarsTable.key, key)),
      )
      .limit(1);
    // A replaced variable keeps the scheme its app was reading.
    const valueEnc = encryptSecret(
      linkedConnectionString(db, stored, reach, written(existing)),
    );
    if (!existing) {
      await insertEnvVars(tx, [
        {
          id: newId("env"),
          appId: input.appId,
          key,
          valueEnc,
          targets: LINK_TARGETS,
          type: "secret",
          note: null,
          databaseId: db.id,
          databaseUnlinked: false,
          createdByUserId: userId,
          createdByExtension: currentExtension(),
          updatedByUserId: userId,
          updatedByExtension: currentExtension(),
          createdAt: nowIso(),
          updatedAt: nowIso(),
        },
      ]);
      return;
    }
    await tx
      .update(envVarsTable)
      .set({
        valueEnc,
        type: "secret",
        databaseId: db.id,
        databaseUnlinked: false,
        updatedByUserId: userId,
        updatedByExtension: currentExtension(),
        updatedAt: nowIso(),
      })
      .where(eq(envVarsTable.id, existing.id));
    await tx
      .delete(envVarTargetsTable)
      .where(eq(envVarTargetsTable.envVarId, existing.id));
    await tx
      .insert(envVarTargetsTable)
      .values(
        LINK_TARGETS.map((target) => ({ envVarId: existing.id, target })),
      );
  });
  await markPendingChanges([input.appId]);
  const actor = await actorName();
  await recordActivity(
    "env",
    activityText("databases.connected", {
      database: db.name,
      app: app.name,
      key,
    }),
    actor,
    input.appId,
    teamId,
    null,
    db.id,
  );
}

// Unlink keeps the value the app gets today; only the following stops.
export async function unlinkEnv(id: string): Promise<string> {
  const e = await loadEnvVar(id);
  if (!e?.databaseId) throw userError("databases.link.variableNotConnected");
  await unlinkVars(e.appId, [e]);
  return e.appId;
}

export async function disconnectDatabase(input: {
  appId: string;
  databaseId: string;
}): Promise<void> {
  await requireAppCapability(input.appId, "manage_env");
  const vars = (await loadEnvVarsForApp(input.appId)).filter(
    (v) => v.databaseId === input.databaseId,
  );
  if (vars.length === 0) throw userError("databases.link.notConnected");
  await unlinkVars(input.appId, vars);
}

async function unlinkVars(appId: string, vars: EnvVar[]): Promise<void> {
  const { teamId, userId } = await requireAppCapability(appId, "manage_env");
  const databaseId = vars[0]!.databaseId!;
  const [{ vars: live }, [db]] = await Promise.all([
    withLinkedValues(appId, vars, "any"),
    getDb()
      .select({ name: databasesTable.name })
      .from(databasesTable)
      .where(eq(databasesTable.id, databaseId)),
  ]);
  await getDb().transaction(async (tx) => {
    for (const v of live)
      await tx
        .update(envVarsTable)
        .set({
          valueEnc: v.valueEnc,
          databaseId: null,
          databaseUnlinked: true,
          updatedByUserId: userId,
          updatedByExtension: currentExtension(),
          updatedAt: nowIso(),
        })
        .where(and(eq(envVarsTable.id, v.id), eq(envVarsTable.appId, appId)));
  });
  const actor = await actorName();
  await recordActivity(
    "env",
    activityText("databases.unfollowed", {
      keys: vars.map((v) => v.key).join(", "),
      count: vars.length,
      database: db?.name ?? "its database",
    }),
    actor,
    appId,
    teamId,
    null,
    databaseId,
  );
}

// The connected apps that are not in `environmentId`: a database moved there would leave them behind.
const appsApart = (
  databaseId: string,
  teamId: string,
  environmentId: string | null,
  scope?: SQL,
) =>
  getDb()
    .selectDistinct({ id: appsTable.id, name: appsTable.name })
    .from(envVarsTable)
    .innerJoin(appsTable, eq(envVarsTable.appId, appsTable.id))
    .where(
      and(
        eq(envVarsTable.databaseId, databaseId),
        eq(appsTable.teamId, teamId),
        environmentId
          ? or(
              isNull(appsTable.environmentId),
              ne(appsTable.environmentId, environmentId),
            )
          : isNotNull(appsTable.environmentId),
        scope,
      ),
    );

export async function connectedAppIdsApart(
  databaseId: string,
  teamId: string,
  environmentId: string | null,
): Promise<string[]> {
  return (await appsApart(databaseId, teamId, environmentId)).map((a) => a.id);
}

// Names only the apps the viewer's scope reaches; the rest are counted.
export async function connectedAppsLabel(
  databaseId: string,
  teamId: string,
  environmentId: string | null,
): Promise<((locale: Locale) => string) | null> {
  const [all, seen] = await Promise.all([
    appsApart(databaseId, teamId, environmentId),
    appsApart(databaseId, teamId, environmentId, appScopeWhere()),
  ]);
  if (all.length === 0) return null;
  const names = seen.map((a) => a.name).sort();
  const others = all.length - seen.length;
  return (locale) => {
    const items = others
      ? [
          ...names,
          translateError(locale, "databases.otherApps", { count: others }),
        ]
      : names;
    // English keeps joinNames' wording byte for byte.
    return locale === DEFAULT_LOCALE
      ? joinNames(items)
      : new Intl.ListFormat(locale, { type: "conjunction" }).format(items);
  };
}

// All or nothing: refused before any change when one of the apps is not the viewer's to edit.
export async function disconnectDatabaseFromAllApps(
  databaseId: string,
): Promise<number> {
  const teamId = await requireActiveTeamId();
  const db = await loadDatabase(databaseId, teamId, { forRead: true });
  if (!db) throw userError("databases.notFound");
  const rows = await getDb()
    .selectDistinct({ appId: envVarsTable.appId })
    .from(envVarsTable)
    .innerJoin(appsTable, eq(envVarsTable.appId, appsTable.id))
    .where(
      and(
        eq(envVarsTable.databaseId, databaseId),
        eq(appsTable.teamId, teamId),
      ),
    );
  const appIds = rows.map((r) => r.appId);
  for (const appId of appIds) await requireAppCapability(appId, "manage_env");
  for (const appId of appIds)
    await unlinkVars(
      appId,
      (await loadEnvVarsForApp(appId)).filter(
        (v) => v.databaseId === databaseId,
      ),
    );
  return appIds.length;
}

export async function markLinkedAppsPending(databaseId: string): Promise<void> {
  const rows = await getDb()
    .selectDistinct({ appId: envVarsTable.appId })
    .from(envVarsTable)
    .where(eq(envVarsTable.databaseId, databaseId));
  await markPendingChanges(rows.map((r) => r.appId));
}
