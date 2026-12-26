import "server-only";

import { and, eq, inArray } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  sharedEnvVars as varsTable,
  sharedEnvVarEnvironments as envJunction,
  sharedEnvVarProjects as projJunction,
} from "../../db/schema/control-plane/env-vars";
import {
  projects as projectsTable,
  environments as environmentsTable,
} from "../../db/schema/control-plane/projects";
import { actorName } from "../../auth/current-user";
import { newId, nowIso } from "../../ids";
import { requireCapability, requireTeamWide } from "../../membership";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import {
  markPendingChanges,
  markPendingChangesForSharedVar,
} from "../pending-changes";
import { withKeyedLock } from "../keyed-mutex";
import { requireAppCapability } from "../node-access";
import { encryptSecret } from "../../crypto";
import { KEY_RE, noteInput } from "../../env-file";
import { ALL_ENV_TARGETS, sanitizeTargets } from "../../types/env";
import type { EnvTarget } from "../../types/env";
import { MASK } from "./display";
import { loadVisibleToTeam } from "./visibility";
import {
  currentAppLinks,
  currentReach,
  insertScopeChildren,
  replaceAppLinks,
  replaceTargets,
  replaceTeams,
} from "./junctions";
import { userError } from "../../i18n/user-error";

const ownedBy = (teamId: string) => eq(varsTable.teamId, teamId);

interface SharedVarInput {
  id?: string;
  key: string;
  value: string;
  type: "plain" | "secret";
  targets?: EnvTarget[];
  teamWide: boolean;
  environmentIds: string[];
  projectIds: string[];
  appIds?: string[];
  // Left out keeps the stored note; null clears it.
  note?: string | null;
}

export async function saveSharedVar(input: SharedVarInput): Promise<string> {
  await requireTeamWide("shared variables");
  const { teamId, userId } = await requireCapability("manage_env");
  // One save at a time per team: a twin is looked for, then the row is written.
  return withKeyedLock(`shared-vars:${teamId}`, () =>
    saveUnlocked(input, teamId, userId),
  );
}

async function saveUnlocked(
  input: SharedVarInput,
  teamId: string,
  userId: string | null,
): Promise<string> {
  const actor = await actorName();
  const teamIds = input.teamWide ? [teamId] : [];
  const reach = await currentReach(input.id);
  const key = input.key.trim();
  if (!KEY_RE.test(key)) throw userError("env.variableNameInvalid");
  const note = input.note === undefined ? undefined : noteInput(input.note);
  const targets = input.targets?.length ? sanitizeTargets(input.targets) : null;

  const environmentIds = await filterTeamEnvironments(
    teamId,
    input.environmentIds,
  );
  const projectIds = await filterTeamProjects(teamId, input.projectIds);
  const appIds = input.appIds
    ? await filterTeamApps(teamId, input.appIds)
    : undefined;
  const storedLinks = await currentAppLinks(teamId, input.id);

  if (appIds) {
    const incoming = new Set(appIds);
    const changed = [
      ...appIds.filter((id) => !storedLinks.includes(id)),
      ...storedLinks.filter((id) => !incoming.has(id)),
    ];
    for (const appId of changed)
      await requireAppCapability(appId, "manage_env");
  }

  const reachesByLink = appIds ? appIds.length > 0 : storedLinks.length > 0;
  const reachesNothing =
    teamIds.length === 0 &&
    environmentIds.length === 0 &&
    projectIds.length === 0 &&
    !reachesByLink;
  const stranded =
    Boolean(input.id) &&
    reach.teams.length === 0 &&
    reach.environments.length === 0 &&
    reach.projects.length === 0 &&
    storedLinks.length === 0;
  if (reachesNothing && !stranded) throw userError("env.shared.reachRequired");

  if (!input.id) {
    const same = (a: string[], b: string[]) =>
      a.length === b.length && [...a].sort().join() === [...b].sort().join();
    const twin = (await loadVisibleToTeam(teamId)).find(
      (v) =>
        v.key === key &&
        v.teamWide === input.teamWide &&
        same(v.environmentIds, environmentIds) &&
        same(v.projectIds, projectIds) &&
        same(v.appIds, appIds ?? []),
    );
    if (twin) throw userError("env.shared.twin", { key });
  }

  const keepValue = input.value === MASK;
  let savedId = input.id ?? "";

  await getDb().transaction(async (tx) => {
    if (input.id) {
      const owned = ownedBy(teamId);
      const existing = await tx
        .select({
          id: varsTable.id,
          key: varsTable.key,
          type: varsTable.type,
        })
        .from(varsTable)
        .where(and(eq(varsTable.id, input.id), owned))
        .limit(1);
      if (!existing[0]) throw userError("env.variableNotFound");
      if (existing[0].type === "secret") {
        const frozen =
          key !== existing[0].key || input.type !== "secret" || !keepValue;
        if (frozen)
          throw userError("env.secretImmutable", { key: existing[0].key });
      }
      await tx
        .update(varsTable)
        .set({
          key,
          ...(keepValue ? {} : { valueEnc: encryptSecret(input.value) }),
          type: input.type,
          ...(note !== undefined && { note }),
          updatedByUserId: userId,
          updatedAt: nowIso(),
        })
        .where(and(eq(varsTable.id, input.id), owned));
      await replaceTargets(tx, input.id, targets);
      await tx.delete(envJunction).where(eq(envJunction.varId, input.id));
      await tx.delete(projJunction).where(eq(projJunction.varId, input.id));
      await insertScopeChildren(tx, input.id, environmentIds, projectIds);
      await replaceTeams(tx, input.id, teamIds);
      await replaceAppLinks(tx, input.id, appIds, storedLinks);
      savedId = input.id;
    } else {
      const id = newId("svar");
      const now = nowIso();
      await tx.insert(varsTable).values({
        id,
        teamId,
        key,
        valueEnc: encryptSecret(input.value),
        type: input.type,
        note: note ?? null,
        createdByUserId: userId,
        updatedByUserId: userId,
        createdAt: now,
        updatedAt: now,
      });
      await replaceTargets(tx, id, targets ?? [...ALL_ENV_TARGETS]);
      await insertScopeChildren(tx, id, environmentIds, projectIds);
      await replaceTeams(tx, id, teamIds);
      await replaceAppLinks(tx, id, appIds, []);
      savedId = id;
    }
  });
  await recordActivity(
    "env",
    activityText(input.id ? "env.sharedUpdated" : "env.sharedCreated", { key }),
    actor,
    null,
    teamId,
  );
  await markPendingChangesForSharedVar(savedId);
  // An App unlinked here still runs with it until its next deploy.
  if (appIds)
    await markPendingChanges(storedLinks.filter((id) => !appIds.includes(id)));
  return savedId;
}

// A note is not deployed: no pending changes, no "updated by". Activity still says who wrote it.
export async function setSharedVarNote(
  id: string,
  raw: string | null,
): Promise<void> {
  await requireTeamWide("shared variables");
  const { teamId } = await requireCapability("manage_env");
  const note = noteInput(raw);
  const owned = ownedBy(teamId);
  const [existing] = await getDb()
    .select({ key: varsTable.key, note: varsTable.note })
    .from(varsTable)
    .where(and(eq(varsTable.id, id), owned))
    .limit(1);
  if (!existing) throw userError("notFound");
  if (existing.note === note) return;
  await getDb()
    .update(varsTable)
    .set({ note })
    .where(and(eq(varsTable.id, id), owned));
  const actor = await actorName();
  await recordActivity(
    "env",
    activityText(note ? "env.sharedNoteUpdated" : "env.sharedNoteRemoved", {
      key: existing.key,
    }),
    actor,
    null,
    teamId,
  );
}

export async function makeSharedVarSecret(id: string): Promise<void> {
  await requireTeamWide("shared variables");
  const { teamId, userId } = await requireCapability("manage_env");
  const owned = ownedBy(teamId);
  const [existing] = await getDb()
    .select({ id: varsTable.id })
    .from(varsTable)
    .where(and(eq(varsTable.id, id), owned))
    .limit(1);
  if (!existing) throw userError("notFound");
  const changed = await getDb()
    .update(varsTable)
    .set({ type: "secret", updatedByUserId: userId, updatedAt: nowIso() })
    .where(and(eq(varsTable.id, id), owned, eq(varsTable.type, "plain")))
    .returning({ key: varsTable.key });
  if (!changed.length) return;
  await markPendingChangesForSharedVar(id);
  const actor = await actorName();
  await recordActivity(
    "env",
    activityText("env.sharedMadeSecret", { key: changed[0].key }),
    actor,
    null,
    teamId,
  );
}

// A migration moving a variable it created onto the address its app landed on; its reach stays as it is.
export async function setImportedSharedVarValue(
  id: string,
  value: string,
): Promise<void> {
  await requireTeamWide("shared variables");
  const { teamId, userId } = await requireCapability("manage_env");
  const changed = await getDb()
    .update(varsTable)
    .set({
      valueEnc: encryptSecret(value),
      updatedByUserId: userId,
      updatedAt: nowIso(),
    })
    .where(and(eq(varsTable.id, id), eq(varsTable.teamId, teamId)))
    .returning({ key: varsTable.key });
  if (!changed[0]) throw userError("notFound");
  await markPendingChangesForSharedVar(id);
  const actor = await actorName();
  await recordActivity(
    "env",
    activityText("env.sharedEdited", { key: changed[0].key }),
    actor,
    null,
    teamId,
  );
}

export async function deleteSharedVar(id: string): Promise<void> {
  await requireTeamWide("shared variables");
  const { teamId } = await requireCapability("manage_env");
  const actor = await actorName();
  const owned = ownedBy(teamId);
  const rows = await getDb()
    .select({ key: varsTable.key })
    .from(varsTable)
    .where(and(eq(varsTable.id, id), owned))
    .limit(1);
  if (!rows[0]) throw userError("notFound");
  await markPendingChangesForSharedVar(id);
  await getDb()
    .delete(varsTable)
    .where(and(eq(varsTable.id, id), owned));
  await recordActivity(
    "env",
    activityText("env.sharedDeleted", { key: rows[0].key }),
    actor,
    null,
    teamId,
  );
}

async function filterTeamEnvironments(
  teamId: string,
  ids: string[],
): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await getDb()
    .select({ id: environmentsTable.id })
    .from(environmentsTable)
    .innerJoin(projectsTable, eq(environmentsTable.projectId, projectsTable.id))
    .where(
      and(
        inArray(environmentsTable.id, unique),
        eq(projectsTable.teamId, teamId),
      ),
    );
  return rows.map((r) => r.id);
}

async function filterTeamProjects(
  teamId: string,
  ids: string[],
): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await getDb()
    .select({ id: projectsTable.id })
    .from(projectsTable)
    .where(
      and(inArray(projectsTable.id, unique), eq(projectsTable.teamId, teamId)),
    );
  return rows.map((r) => r.id);
}

async function filterTeamApps(
  teamId: string,
  ids: string[],
): Promise<string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await getDb()
    .select({ id: appsTable.id })
    .from(appsTable)
    .where(and(inArray(appsTable.id, unique), eq(appsTable.teamId, teamId)));
  return rows.map((r) => r.id);
}
