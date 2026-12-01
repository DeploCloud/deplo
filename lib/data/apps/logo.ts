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
import { publishAppChanged } from "../../graphql/pubsub";

export async function updateAppLogo(
  id: string,
  logo: string | null,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const user = (await getCurrentUser())!;
  const given = logo?.trim() ? logo.trim() : null;
  if (given && !isValidLogoValue(given)) {
    throw new Error("Unsupported logo image");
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
    if (!exists) throw new Error("App not found");
    return;
  }
  await recordActivity("app", `Updated app logo`, user.name, id);
}

function noIconFoundMessage(
  app: Parameters<typeof detectAppFavicon>[0],
): string {
  if (faviconSourceKind(app) === "app-files") {
    return "No icon found. Deplo looked in this app's files and asked the running app for its favicon - check that the app is running and serves one.";
  }
  return "No file named favicon (SVG, PNG or ICO) found in this app's files";
}

async function detectLogo(id: string, teamId: string): Promise<string> {
  const project = await loadAppGraph(id);
  if (!project || project.teamId !== teamId) {
    throw new Error("App not found");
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
        throw new Error(
          "The server that runs this app didn't answer, so Deplo couldn't read its files. It may be offline.",
          { cause: e },
        );
      }
      throw e;
    },
  );
  if (!detected || !isValidLogoValue(detected)) {
    throw new Error(noIconFoundMessage(project));
  }
  return shrinkLogo(detected);
}

/** Detects the app's own favicon without saving it, for a draft the user saves later. */
export async function findAppLogo(id: string): Promise<string> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  return detectLogo(id, membership.teamId);
}

export async function redetectAppLogo(id: string): Promise<string> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const user = (await getCurrentUser())!;
  const logo = await detectLogo(id, membership.teamId);
  await getDb()
    .update(appsTable)
    .set({ logo, logoTone: null, updatedAt: nowIso() })
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)));
  await recordActivity("app", `Detected app logo from source`, user.name, id);
  publishAppChanged(id);
  return logo;
}
