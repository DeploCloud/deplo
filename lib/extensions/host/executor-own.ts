import "server-only";

// The calls that act on no Deplo resource: what a person set, a request out, a word to who clicked.
import type {
  HostCall,
  HostCallInput,
  Manifest,
} from "@deplocloud/sdk/manifest";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps } from "../../db/schema/control-plane/apps";
import { extensionBadges } from "../../db/schema/control-plane/extensions";
import { nowIso } from "../../ids";
import { memberReachesResource } from "../../membership";
import { storedSettings } from "../settings";
import { netFetch } from "./net-fetch";
import { notFound } from "./v1";

export type Toast = Required<HostCallInput<"ui.toast">>;

interface OwnContext {
  installationId: string;
  // Null when the extension acts alone, on a staff click too.
  userId: string | null;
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
      return setBadge(input as Required<HostCallInput<"ui.slot">>, ctx);
  }
}

async function setBadge(
  { slot, appId, badge }: Required<HostCallInput<"ui.slot">>,
  { installationId, userId }: OwnContext,
): Promise<null> {
  const [app] = await getDb()
    .select({ teamId: apps.teamId })
    .from(apps)
    .where(eq(apps.id, appId));
  // An app the person cannot see answers like one that does not exist.
  if (
    !app ||
    (userId && !(await memberReachesResource(userId, app.teamId, "app", appId)))
  )
    throw notFound("app");
  if (!badge) {
    await getDb()
      .delete(extensionBadges)
      .where(
        and(
          eq(extensionBadges.installationId, installationId),
          eq(extensionBadges.slot, slot),
          eq(extensionBadges.appId, appId),
        ),
      );
    return null;
  }
  const set = { label: badge.label, tone: badge.tone!, updatedAt: nowIso() };
  await getDb()
    .insert(extensionBadges)
    .values({ installationId, slot, appId, ...set })
    .onConflictDoUpdate({
      target: [
        extensionBadges.installationId,
        extensionBadges.slot,
        extensionBadges.appId,
      ],
      set,
    });
  return null;
}
