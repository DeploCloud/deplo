import "server-only";

import { eq } from "drizzle-orm";

import { getDb, type DbTx } from "../../db/client";
import {
  teamCeilingCapabilities,
  teamCeilings,
} from "../../db/schema/control-plane/identity";
import { actorName } from "../../auth/current-user";
import {
  extensionAlone,
  isInstanceAdmin,
  requireActiveTeamId,
  requireInstanceAdmin,
} from "../../membership";
import { isHostingProfile } from "../hosting/profile";
import { nowIso } from "../../ids";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { ALL_CAPABILITIES, type Capability } from "../../types/identity";
import { recordActivity } from "../activity";
import { lifecycleLock, teamState } from "./suspension";
import { withKeyedLock } from "../keyed-mutex";

/** The team's ceiling, or null when it has none. */
export async function readTeamCeiling(
  teamId: string,
): Promise<Capability[] | null> {
  const db = getDb();
  const [row] = await db
    .select({ teamId: teamCeilings.teamId })
    .from(teamCeilings)
    .where(eq(teamCeilings.teamId, teamId))
    .limit(1);
  if (!row) return null;
  const caps = await db
    .select({ capability: teamCeilingCapabilities.capability })
    .from(teamCeilingCapabilities)
    .where(eq(teamCeilingCapabilities.teamId, teamId));
  const held = new Set(caps.map((c) => c.capability));
  return ALL_CAPABILITIES.filter((c) => c === "view" || held.has(c));
}

export interface TeamLifecycle {
  suspended: boolean;
  /** The link to pay that came with the suspension, if any. */
  payUrl: string | null;
  /** What the team's ceiling leaves out, for the pickers to show as unavailable. */
  outsidePlan: Capability[];
  /** False when Deplo, not the viewer, picks where the team runs. */
  serverChoice: boolean;
}

/** For the dashboard: the banner and the pickers of the active team. */
export async function activeTeamLifecycle(): Promise<TeamLifecycle> {
  const teamId = await requireActiveTeamId();
  const [state, ceiling, capped] = await Promise.all([
    teamState(teamId),
    readTeamCeiling(teamId),
    capsServerChoice(teamId),
  ]);
  return {
    suspended: state.suspendedAt != null,
    payUrl: state.suspendedAt ? state.suspendedPayUrl : null,
    outsidePlan: ceiling
      ? ALL_CAPABILITIES.filter((c) => !ceiling.includes(c))
      : [],
    serverChoice: !capped,
  };
}

/** Hosting: Deplo, not a member, picks where a capped team runs (design §6.2, decision 2026-12-25). An extension alone is no member, and no ceiling bounds it. */
export async function capsServerChoice(teamId: string): Promise<boolean> {
  return (
    extensionAlone() === null &&
    (await isHostingProfile()) &&
    !(await isInstanceAdmin()) &&
    (await readTeamCeiling(teamId)) !== null
  );
}

export async function assertServerChoiceAllowed(teamId: string): Promise<void> {
  if (await capsServerChoice(teamId))
    throw userError("teams.ceiling.serverChoice");
}

/** Staff: set a team's ceiling; null lifts it. */
export async function setTeamCeiling(
  teamId: string,
  capabilities: readonly string[] | null,
): Promise<Capability[] | null> {
  await requireInstanceAdmin();
  return writeTeamCeiling(teamId, capabilities, { actor: await actorName() });
}

/** For a team with no ceiling yet, a new one included, in the caller's transaction. */
export async function insertCeiling(
  tx: DbTx,
  teamId: string,
  capabilities: readonly string[],
): Promise<Capability[]> {
  const caps = ALL_CAPABILITIES.filter(
    (c) => c === "view" || capabilities.includes(c),
  );
  await tx.insert(teamCeilings).values({ teamId, updatedAt: nowIso() });
  await tx
    .insert(teamCeilingCapabilities)
    .values(caps.map((capability) => ({ teamId, capability })));
  return caps;
}

/** Ungated, for the hosting engine too: the caller holds its own gate. */
export async function writeTeamCeiling(
  teamId: string,
  capabilities: readonly string[] | null,
  opts: { actor: string },
): Promise<Capability[] | null> {
  const unknown = capabilities?.find(
    (c) => !(ALL_CAPABILITIES as string[]).includes(c),
  );
  if (unknown)
    throw userError("teams.ceiling.unknown", { capability: unknown });
  return withKeyedLock(lifecycleLock(teamId), async () => {
    await teamState(teamId);
    const caps = await getDb().transaction(async (tx) => {
      await tx.delete(teamCeilings).where(eq(teamCeilings.teamId, teamId));
      return capabilities && insertCeiling(tx, teamId, capabilities);
    });
    await recordActivity(
      "instance",
      caps
        ? activityText("teams.ceilingSet", { count: caps.length })
        : activityText("teams.ceilingLifted"),
      opts.actor,
      null,
      teamId,
    );
    return caps;
  });
}
