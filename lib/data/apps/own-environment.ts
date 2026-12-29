import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { teamProjectOrder } from "../../db/schema/control-plane/display-order";
import {
  environments as environmentsTable,
  projects as projectsTable,
} from "../../db/schema/control-plane/projects";
import { newId, nowIso } from "../../ids";
import { defaultEnvironmentRows } from "../environments";
import { cleanName, uniqueProjectSlug } from "../projects/rows";
import { teamBounds } from "../team-lifecycle/bounds";

// DEP-283: a team that cannot create Apps (a single-App team) gets each App in an Environment of
// its own, so each App has its own network (ADR-0028).
export async function needsOwnEnvironment(teamId: string): Promise<boolean> {
  const { ceiling } = await teamBounds(teamId);
  return ceiling != null && !ceiling.has("create_apps");
}

export async function ownEnvironmentFor(
  teamId: string,
  appName: string,
  ownerUserId: string | null,
): Promise<{ projectId: string; environmentId: string }> {
  const now = nowIso();
  const name = cleanName(appName);
  const projectId = newId("prc");
  const rows = defaultEnvironmentRows(projectId, now);
  const env = rows.find((r) => r.isDefault) ?? rows[0];
  const slug = await uniqueProjectSlug(teamId, name);
  await getDb().transaction(async (tx) => {
    await tx.insert(projectsTable).values({
      id: projectId,
      teamId,
      name,
      slug,
      color: null,
      ownerUserId,
      createdAt: now,
      updatedAt: now,
    });
    const order = await tx
      .select({ position: teamProjectOrder.position })
      .from(teamProjectOrder)
      .where(eq(teamProjectOrder.teamId, teamId));
    const next = order.reduce((m, r) => Math.max(m, r.position + 1), 0);
    await tx
      .insert(teamProjectOrder)
      .values({ teamId, projectId, position: next });
    await tx.insert(environmentsTable).values(rows);
  });
  return { projectId, environmentId: env.id! };
}
