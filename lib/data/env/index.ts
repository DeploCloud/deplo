import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import { currentExtension } from "../../auth/request-context";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import {
  envVars as envVarsTable,
  envVarTargets as envVarTargetsTable,
} from "../../db/schema/control-plane/env-vars";
import { getCurrentUser, actorName } from "../../auth/current-user";
import { newId, nowIso } from "../../ids";
import { requireMembership } from "../../membership";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { withKeyedLock } from "../keyed-mutex";
import { markPendingChanges } from "../pending-changes";
import {
  appCapabilitiesForTeam,
  hasAppCapability,
  requireAppCapability,
} from "../node-access";
import { encryptSecret, decryptSecret } from "../../crypto";
import { KEY_RE, noteInput } from "../../env-file";
import {
  insertEnvVars,
  loadEnvVar,
  loadEnvVarsForApp,
  loadEnvVarsForApps,
  appScopeWhere,
} from "../app-graph-load";
import { authorOf, loadUserIdentities } from "../users/identity";
import { envDatabaseRefs } from "../databases/linked-values";
import { autoLinkAppEnv, type AutoLink } from "../databases/autolink";
import { ALL_ENV_TARGETS, sanitizeTargets } from "../../types/env";
import type {
  EnvDatabaseRef,
  EnvTarget,
  EnvVar,
  EnvVarDTO,
} from "../../types/env";
import type { VarAuthor } from "../../types/identity";
import { userError } from "../../i18n/user-error";

const MASK = "••••••••••••";

function toDTO(
  e: EnvVar,
  authors: Map<string, VarAuthor>,
  refs?: Awaited<ReturnType<typeof envDatabaseRefs>>,
): EnvVarDTO {
  const isSecret = e.type === "secret";
  const ref = (m?: Map<string, EnvDatabaseRef>) => m?.get(e.id) ?? null;
  return {
    id: e.id,
    key: e.key,
    value: isSecret
      ? MASK
      : (refs?.live.get(e.id) ?? decryptSecret(e.valueEnc)),
    masked: isSecret,
    targets: e.targets,
    type: e.type,
    note: e.note,
    connected: e.databaseId != null,
    database: ref(refs?.connected),
    detectedDatabase: ref(refs?.detected),
    createdBy: authorOf(e.createdByUserId, authors, e.createdByExtension),
    updatedBy: authorOf(e.updatedByUserId, authors, e.updatedByExtension),
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
  };
}

function authorIds(vars: EnvVar[]): (string | null)[] {
  return vars.flatMap((e) => [e.createdByUserId, e.updatedByUserId]);
}

export async function listEnv(appId: string): Promise<EnvVarDTO[]> {
  if (!(await hasAppCapability(appId, "manage_env"))) return [];
  const vars = (await loadEnvVarsForApp(appId)).sort((a, b) =>
    a.key.localeCompare(b.key),
  );
  const [authors, refs, canReveal] = await Promise.all([
    loadUserIdentities(authorIds(vars)),
    envDatabaseRefs(appId, vars),
    hasAppCapability(appId, "reveal_secrets"),
  ]);
  // The live string carries the database's current password, so it is a reveal.
  if (!canReveal) refs.live.clear();
  return vars.map((e) => toDTO(e, authors, refs));
}

export interface AppEnvGroup {
  app: {
    id: string;
    name: string;
    slug: string;
    projectId: string | null;
    environmentId: string | null;
    logo: string | null;
    primaryDomain: string | null;
  };
  vars: EnvVarDTO[];
}

async function loadPrimaryDomains(
  appIds: string[],
): Promise<Map<string, string>> {
  if (appIds.length === 0) return new Map();
  const rows = await getDb()
    .select({ appId: domainsTable.appId, name: domainsTable.name })
    .from(domainsTable)
    .where(
      and(
        inArray(domainsTable.appId, appIds),
        eq(domainsTable.isPrimary, true),
      ),
    );
  return new Map(rows.map((r) => [r.appId, r.name]));
}

export async function listEnvManageableApps(): Promise<AppEnvGroup["app"][]> {
  const { teamId } = await requireMembership();
  const rows = await getDb()
    .select({
      id: appsTable.id,
      name: appsTable.name,
      slug: appsTable.slug,
      projectId: appsTable.projectId,
      environmentId: appsTable.environmentId,
      logo: appsTable.logo,
      folderId: appsTable.folderId,
    })
    .from(appsTable)
    .where(and(eq(appsTable.teamId, teamId), appScopeWhere()));
  const reach = await appCapabilitiesForTeam(teamId, rows);
  const apps = rows.filter((p) => reach.get(p.id)?.includes("manage_env"));
  const primaryDomains = await loadPrimaryDomains(apps.map((p) => p.id));
  return apps
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      projectId: p.projectId,
      environmentId: p.environmentId,
      logo: p.logo ?? null,
      primaryDomain: primaryDomains.get(p.id) ?? null,
    }));
}

export async function listAllAppEnv(): Promise<AppEnvGroup[]> {
  const apps = await listEnvManageableApps();
  const all = await loadEnvVarsForApps(apps.map((p) => p.id));
  const authors = await loadUserIdentities(authorIds(all));
  const byApp = new Map<string, EnvVar[]>();
  for (const e of all) {
    const list = byApp.get(e.appId) ?? [];
    list.push(e);
    byApp.set(e.appId, list);
  }
  return apps.map((app) => ({
    app,
    vars: (byApp.get(app.id) ?? [])
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((e) => toDTO(e, authors)),
  }));
}

// One writer at a time per App: a name is looked up, then written.
function envTransaction<T>(
  appId: string,
  run: (tx: DbTx) => Promise<T>,
): Promise<T> {
  return withKeyedLock(`env:${appId}`, () => getDb().transaction(run));
}

async function writeEnvVar(
  tx: DbTx,
  userId: string | null,
  input: {
    appId: string;
    key: string;
    value: string;
    targets: EnvTarget[] | null;
    type: "plain" | "secret";
    note: string | null | undefined;
  },
): Promise<void> {
  const { appId, key, note, targets } = input;
  const existing = await tx
    .select({ id: envVarsTable.id, type: envVarsTable.type })
    .from(envVarsTable)
    .where(and(eq(envVarsTable.appId, appId), eq(envVarsTable.key, key)))
    .limit(1);
  if (existing.length > 0) {
    if (existing[0]!.type === "secret")
      throw userError("env.secretImmutable", { key });
    const varId = existing[0]!.id;
    await tx
      .update(envVarsTable)
      .set({
        valueEnc: encryptSecret(input.value),
        type: input.type,
        ...(note !== undefined && { note }),
        databaseId: null,
        updatedByUserId: userId,
        updatedByExtension: currentExtension(),
        updatedAt: nowIso(),
      })
      .where(eq(envVarsTable.id, varId));
    if (targets) {
      await tx
        .delete(envVarTargetsTable)
        .where(eq(envVarTargetsTable.envVarId, varId));
      await tx
        .insert(envVarTargetsTable)
        .values(targets.map((target) => ({ envVarId: varId, target })));
    }
  } else {
    await insertEnvVars(tx, [
      {
        id: newId("env"),
        appId,
        key,
        valueEnc: encryptSecret(input.value),
        targets: targets ?? [...ALL_ENV_TARGETS],
        type: input.type,
        note: note ?? null,
        databaseId: null,
        databaseUnlinked: false,
        createdByUserId: userId,
        createdByExtension: currentExtension(),
        updatedByUserId: userId,
        updatedByExtension: currentExtension(),
        createdAt: nowIso(),
        updatedAt: nowIso(),
      },
    ]);
  }
}

export async function upsertEnv(input: {
  appId: string;
  key: string;
  value: string;
  targets?: EnvTarget[];
  type: "plain" | "secret";
  // Left out keeps the stored note; null clears it.
  note?: string | null;
}): Promise<AutoLink[]> {
  const { userId } = await requireAppCapability(input.appId, "manage_env");
  const actor = await actorName();
  const key = input.key.trim();
  if (!KEY_RE.test(key)) throw userError("env.variableNameInvalid");
  const note = input.note === undefined ? undefined : noteInput(input.note);
  const targets = input.targets?.length ? sanitizeTargets(input.targets) : null;

  await envTransaction(input.appId, (tx) =>
    writeEnvVar(tx, userId, { ...input, key, note, targets }),
  );
  await markPendingChanges([input.appId]);
  await recordActivity(
    "env",
    activityText("env.updated", { key }),
    actor,
    input.appId,
  );
  return autoLinkAppEnv(input.appId);
}

export async function renameEnv(
  id: string,
  newKeyRaw: string,
): Promise<string> {
  const user = (await getCurrentUser())!;
  const newKey = newKeyRaw.trim();
  if (!KEY_RE.test(newKey)) throw userError("env.variableNameInvalid");
  const existing = await loadEnvVar(id);
  if (!existing) throw userError("env.envVarNotFound");
  const { userId } = await requireAppCapability(existing.appId, "manage_env");
  // A connected variable's value is derived, so only its name is the user's.
  if (existing.type === "secret" && !existing.databaseId)
    throw userError("env.secretImmutable", { key: existing.key });
  if (existing.key === newKey) return existing.appId;
  await envTransaction(existing.appId, async (tx) => {
    const clash = await tx
      .select({ id: envVarsTable.id })
      .from(envVarsTable)
      .where(
        and(
          eq(envVarsTable.appId, existing.appId),
          eq(envVarsTable.key, newKey),
        ),
      )
      .limit(1);
    if (clash.length > 0) throw userError("env.keyTaken", { key: newKey });
    await tx
      .update(envVarsTable)
      .set({
        key: newKey,
        updatedByUserId: userId,
        updatedByExtension: currentExtension(),
        updatedAt: nowIso(),
      })
      .where(
        and(eq(envVarsTable.id, id), eq(envVarsTable.appId, existing.appId)),
      );
  });
  await markPendingChanges([existing.appId]);
  await recordActivity(
    "env",
    activityText("env.renamed", { from: existing.key, to: newKey }),
    user.name,
    existing.appId,
  );
  return existing.appId;
}

interface EnvEntryInput {
  key: string;
  value: string;
  // Left out (or null) keeps the stored note: a .env line without a comment never erases one.
  note?: string | null;
  // Only ever chosen by a person: a pasted line is plain until someone turns this on.
  secret?: boolean | null;
}

interface EnvAddResult {
  added: number;
  skippedSecrets: number;
  autoLinked: AutoLink[];
}

export async function addEnv(
  appId: string,
  entries: EnvEntryInput[],
  targets?: EnvTarget[],
): Promise<EnvAddResult> {
  const { userId } = await requireAppCapability(appId, "manage_env");
  const actor = await actorName();
  const sanitized = targets?.length ? sanitizeTargets(targets) : null;
  const written: string[] = [];
  let skippedSecrets = 0;
  await envTransaction(appId, async (tx) => {
    const secretKeys = new Set(
      (
        await tx
          .select({ key: envVarsTable.key })
          .from(envVarsTable)
          .where(
            and(eq(envVarsTable.appId, appId), eq(envVarsTable.type, "secret")),
          )
      ).map((r) => r.key),
    );
    for (const entry of entries) {
      const key = entry.key.trim();
      if (!KEY_RE.test(key)) continue;
      if (secretKeys.has(key)) {
        skippedSecrets++;
        continue;
      }
      const type = entry.secret ? "secret" : "plain";
      await writeEnvVar(tx, userId, {
        appId,
        key,
        value: entry.value,
        targets: sanitized,
        type,
        note: entry.note == null ? undefined : noteInput(entry.note),
      });
      if (type === "secret") secretKeys.add(key);
      written.push(key);
    }
  });
  if (written.length === 0) return { added: 0, skippedSecrets, autoLinked: [] };
  await markPendingChanges([appId]);
  for (const key of written)
    await recordActivity(
      "env",
      activityText("env.updated", { key }),
      actor,
      appId,
    );
  return {
    added: written.length,
    skippedSecrets,
    autoLinked: await autoLinkAppEnv(appId),
  };
}

export async function setAppEnv(
  appId: string,
  entries: EnvEntryInput[],
  defaultTargets?: EnvTarget[],
  opts?: { overwriteSecrets?: boolean },
): Promise<number> {
  const { userId } = await requireAppCapability(appId, "manage_env");
  const actor = await actorName();
  const targets = defaultTargets?.length
    ? sanitizeTargets(defaultTargets)
    : [...ALL_ENV_TARGETS];

  const wanted = new Map<string, EnvEntryInput>();
  for (const e of entries) {
    const key = e.key.trim();
    if (!KEY_RE.test(key)) continue;
    wanted.set(key, {
      key,
      value: e.value,
      note: e.note == null ? undefined : noteInput(e.note),
    });
  }

  const count = await envTransaction(appId, async (tx) => {
    const existing = await loadEnvVarsForApp(appId, tx);
    const byKey = new Map(existing.map((e) => [e.key, e] as const));
    const created: EnvVar[] = [];
    for (const [key, { value, note }] of wanted) {
      const e = byKey.get(key);
      if (e) {
        if (e.type === "secret" && !opts?.overwriteSecrets) continue;
        // Sent back as it was read: it stays connected to its database.
        const same = decryptSecret(e.valueEnc) === value;
        if (same && (note === undefined || note === e.note)) continue;
        await tx
          .update(envVarsTable)
          .set({
            ...(!same && { valueEnc: encryptSecret(value), databaseId: null }),
            ...(note !== undefined && { note }),
            updatedByUserId: userId,
            updatedByExtension: currentExtension(),
            updatedAt: nowIso(),
          })
          .where(eq(envVarsTable.id, e.id));
      } else {
        created.push({
          id: newId("env"),
          appId,
          key,
          valueEnc: encryptSecret(value),
          targets,
          type: "plain",
          note: note ?? null,
          databaseId: null,
          databaseUnlinked: false,
          createdByUserId: userId,
          createdByExtension: currentExtension(),
          updatedByUserId: userId,
          updatedByExtension: currentExtension(),
          createdAt: nowIso(),
          updatedAt: nowIso(),
        });
      }
    }
    if (created.length > 0) await insertEnvVars(tx, created);
    // A secret can't be read back into the list, so leaving it out never removes it.
    const removed = existing
      .filter(
        (e) =>
          !wanted.has(e.key) && (e.type !== "secret" || opts?.overwriteSecrets),
      )
      .map((e) => e.id);
    if (removed.length > 0)
      await tx.delete(envVarsTable).where(inArray(envVarsTable.id, removed));
    return existing.length + created.length - removed.length;
  });
  await markPendingChanges([appId]);
  await recordActivity(
    "env",
    activityText("env.edited", { count: wanted.size }),
    actor,
    appId,
  );
  await autoLinkAppEnv(appId);
  return count;
}

export async function deleteEnv(id: string): Promise<void> {
  const actor = await actorName();
  const e = await loadEnvVar(id);
  if (!e) throw userError("notFound");
  await requireAppCapability(e.appId, "manage_env");
  await getDb().delete(envVarsTable).where(eq(envVarsTable.id, id));
  await markPendingChanges([e.appId]);
  await recordActivity(
    "env",
    activityText("env.deleted", { key: e.key }),
    actor,
    e.appId,
  );
}

// A note is not deployed: no pending changes, no "updated by". Activity still says who wrote it.
export async function setEnvNote(
  id: string,
  raw: string | null,
): Promise<string> {
  const note = noteInput(raw);
  const existing = await loadEnvVar(id);
  if (!existing) throw userError("env.envVarNotFound");
  await requireAppCapability(existing.appId, "manage_env");
  if (existing.note === note) return existing.appId;
  await getDb()
    .update(envVarsTable)
    .set({ note })
    .where(
      and(eq(envVarsTable.id, id), eq(envVarsTable.appId, existing.appId)),
    );
  const actor = await actorName();
  await recordActivity(
    "env",
    activityText(note ? "env.noteUpdated" : "env.noteRemoved", {
      key: existing.key,
    }),
    actor,
    existing.appId,
  );
  return existing.appId;
}

export async function makeEnvSecret(id: string): Promise<void> {
  const existing = await loadEnvVar(id);
  if (!existing) throw userError("notFound");
  const { userId } = await requireAppCapability(existing.appId, "manage_env");
  const changed = await getDb()
    .update(envVarsTable)
    .set({
      type: "secret",
      updatedByUserId: userId,
      updatedByExtension: currentExtension(),
      updatedAt: nowIso(),
    })
    .where(and(eq(envVarsTable.id, id), eq(envVarsTable.type, "plain")))
    .returning({ key: envVarsTable.key });
  if (!changed.length) return;
  await markPendingChanges([existing.appId]);
  const actor = await actorName();
  await recordActivity(
    "env",
    activityText("env.madeSecret", { key: changed[0].key }),
    actor,
    existing.appId,
  );
}
