import "server-only";

// The calls that act on no Deplo resource: what a person set, a request out, a word to who clicked.
import {
  type HostCall,
  type HostCallInput,
  type Manifest,
  SLOT_SHAPES,
  type SlotName,
} from "@deplocloud/sdk/manifest";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps } from "../../db/schema/control-plane/apps";
import { databases } from "../../db/schema/control-plane/databases";
import { deployments } from "../../db/schema/control-plane/deployments";
import { domains } from "../../db/schema/control-plane/domains";
import { extensionBadges } from "../../db/schema/control-plane/extensions";
import { serverTeams, servers } from "../../db/schema/control-plane/servers";
import { nowIso } from "../../ids";
import { memberHoldsTeamWide, memberReachesResource } from "../../membership";
import { storedSettings } from "../settings";
import { netFetch } from "./net-fetch";
import { notFound } from "./v1";

export type Toast = Required<HostCallInput<"ui.toast">>;

interface OwnContext {
  installationId: string;
  // Null when the extension acts alone, on a staff click too.
  userId: string | null;
  // Null for the same: it acts in no one team.
  teamId: string | null;
  slug: string;
  manifest: Manifest;
  privateToo: boolean;
  toasts: Toast[];
}

export async function runOwn(
  call: HostCall,
  input: Record<string, unknown>,
  ctx: OwnContext,
): Promise<unknown> {
  switch (call) {
    case "settings.read": {
      const set = await storedSettings(ctx.slug, ctx.manifest.settings);
      return set.get(input.name as string)?.value ?? null;
    }
    case "net.fetch":
      return netFetch(input as HostCallInput<"net.fetch">, ctx);
    case "ui.toast":
      ctx.toasts.push(input as Toast);
      return null;
    case "ui.slot":
      return drawSlot(input as HostCallInput<"ui.slot">, ctx);
  }
}

async function drawSlot(
  input: HostCallInput<"ui.slot">,
  ctx: OwnContext,
): Promise<null> {
  const { slot, badge, rows, points } = input;
  const on = SLOT_SHAPES[slot].on!;
  const id = input[on]!;
  // One the person cannot see answers like one that does not exist.
  if (!(await SUBJECTS[on].reached(id, ctx))) throw notFound(SUBJECTS[on].name);
  const { installationId } = ctx;
  const something = badge || rows?.length || points?.length;
  await getDb().transaction(async (tx) => {
    await tx
      .delete(extensionBadges)
      .where(
        and(
          eq(extensionBadges.installationId, installationId),
          eq(extensionBadges.slot, slot),
          eq(extensionBadges[on], id),
        ),
      );
    if (!something) return;
    await tx
      .insert(extensionBadges)
      .values({
        installationId,
        slot,
        [on]: id,
        label: badge?.label ?? null,
        tone: badge?.tone ?? null,
        rows: rows?.length ? rows : null,
        points: points?.length ? points : null,
        updatedAt: nowIso(),
      })
      // Another run of the extension drew it in the same moment.
      .onConflictDoNothing();
  });
  return null;
}

type Subject = NonNullable<(typeof SLOT_SHAPES)[SlotName]["on"]>;
type Reached = (id: string, ctx: OwnContext) => Promise<boolean>;

const owned =
  (table: typeof apps | typeof databases, kind: "app" | "database"): Reached =>
  async (id, { userId }) => {
    const [row] = await getDb()
      .select({ teamId: table.teamId })
      .from(table)
      .where(eq(table.id, id));
    return (
      !!row &&
      (!userId || (await memberReachesResource(userId, row.teamId, kind, id)))
    );
  };
const appReached = owned(apps, "app");

const ofApp =
  (table: typeof deployments | typeof domains): Reached =>
  async (id, ctx) => {
    const [row] = await getDb()
      .select({ appId: table.appId })
      .from(table)
      .where(eq(table.id, id));
    return !!row && appReached(row.appId, ctx);
  };

// As `servers.read` lists them: those of the run's team, to who sees all of it.
const serverReached: Reached = async (id, { userId, teamId }) => {
  const [row] = await getDb()
    .select({ allTeams: servers.allTeams, teamId: serverTeams.teamId })
    .from(servers)
    .leftJoin(
      serverTeams,
      and(eq(serverTeams.serverId, id), eq(serverTeams.teamId, teamId ?? "")),
    )
    .where(eq(servers.id, id));
  if (!row) return false;
  if (!teamId) return !userId;
  return (
    (row.allTeams || row.teamId !== null) &&
    (!userId || (await memberHoldsTeamWide(userId, teamId, "view")))
  );
};

const SUBJECTS: Record<Subject, { name: string; reached: Reached }> = {
  appId: { name: "app", reached: appReached },
  deploymentId: { name: "deployment", reached: ofApp(deployments) },
  domainId: { name: "domain", reached: ofApp(domains) },
  databaseId: { name: "database", reached: owned(databases, "database") },
  serverId: { name: "server", reached: serverReached },
};
