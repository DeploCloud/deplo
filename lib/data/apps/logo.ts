import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { getCurrentUser } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { isValidLogoValue } from "../../apps/logo-shared";
import { shrinkLogo } from "../../apps/logo-shrink";
import { detectAppFavicon } from "../../apps/favicon-detect";
import { faviconSourceKind } from "../../apps/favicon-shared";
import { AgentUnreachableError } from "../../infra/agent-client/errors";
import { appInTeam, loadAppGraph, loadDomainsForApp } from "../app-graph-load";
import { requireAppCapability } from "../node-access";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";

export async function updateAppLogo(
  id: string,
  logo: string | null,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const user = (await getCurrentUser())!;
  const given = logo?.trim() ? logo.trim() : null;
  if (given && !isValidLogoValue(given)) {
    throw userError("apps.logo.unsupported");
  }
  const next = given ? await shrinkLogo(given) : null;

  const updated = await getDb()
    .update(appsTable)
    .set({ logo: next, logoTone: null, updatedAt: nowIso() })
    .where(
      and(
        eq(appsTable.id, id),
        eq(appsTable.teamId, membership.teamId),
        next === null
          ? sql`${appsTable.logo} is not null`
          : sql`${appsTable.logo} is distinct from ${next}`,
      ),
    )
    .returning({ id: appsTable.id });

  if (updated.length === 0) {
    const exists = await appInTeam(id, membership.teamId);
    if (!exists) throw userError("apps.notFound");
    return;
  }
  await recordActivity("app", activityText("apps.logo"), user.name, id);
}

async function detectLogo(id: string, teamId: string): Promise<string> {
  const project = await loadAppGraph(id);
  if (!project || project.teamId !== teamId) {
    throw userError("apps.notFound");
  }
  const domains = await loadDomainsForApp(id);
  const routes = domains.map((d) => ({
    name: d.name,
    service: d.service ?? null,
    port: d.port ?? null,
    pathPrefix: d.pathPrefix ?? "",
    stripPrefix: d.stripPrefix ?? false,
  }));
  const primaryHost =
    domains.find((d) => d.primary)?.name ?? domains[0]?.name ?? "";

  const detected = await detectAppFavicon(project, routes, primaryHost).catch(
    (e) => {
      if (e instanceof AgentUnreachableError) {
        throw Object.assign(userError("apps.logo.serverSilent"), {
          cause: e,
        });
      }
      throw e;
    },
  );
  if (!detected || !isValidLogoValue(detected)) {
    throw userError(
      faviconSourceKind(project) === "app-files"
        ? "apps.logo.noIconRunning"
        : "apps.logo.noFavicon",
    );
  }
  return shrinkLogo(detected);
}

/** Detects the app's own favicon without saving it, for a draft the user saves later. */
export async function findAppLogo(id: string): Promise<string> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  return detectLogo(id, membership.teamId);
}
