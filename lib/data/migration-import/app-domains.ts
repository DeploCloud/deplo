import "server-only";

import { noteLeftRules } from "./domain-rules";
import { type Note } from "../../migration/note";
import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { temporaryAddressTls } from "../../deploy/domains";
import type { MappedDomain } from "../../migration/map/domains";
import { type DomainPatch, addDomain, updateDomain } from "../domains/crud";
import {
  addImportedDomains,
  applyImportedRoute,
  type ImportedRoute,
} from "../domains/imported-routes";
import { getServerById } from "../servers/roster";
import { serverWildcardIp } from "../servers/addresses";
import type { createApp } from "../apps/create";
import { lines, reason, reportText } from "../../migration/report-text";

function importedRoute(d: MappedDomain): ImportedRoute {
  return {
    sourceHost: d.host,
    port: d.port,
    pathPrefix: d.pathPrefix,
    stripPrefix: d.stripPrefix,
    certProvider: d.certProvider,
    entrypoint: d.entrypoint,
    service: d.service,
  };
}

// What another Deplo set on the domain beyond its route; nothing for a platform that has no such rules.
function domainRules(
  d: MappedDomain,
): Pick<
  DomainPatch,
  "middlewares" | "corsOrigins" | "securityHeaders" | "proxied"
> {
  const r = d.rules;
  if (!r) return {};
  return {
    ...(r.middlewares ? { middlewares: r.middlewares } : {}),
    ...(r.corsOrigins ? { corsOrigins: r.corsOrigins } : {}),
    ...(r.securityHeaders !== undefined
      ? { securityHeaders: r.securityHeaders }
      : {}),
    ...(r.proxied !== undefined ? { proxied: r.proxied } : {}),
  };
}

async function addExtraDomain(
  appId: string,
  d: MappedDomain,
  notes: Note[],
): Promise<boolean> {
  try {
    await addDomain(appId, d.host, {
      port: d.port,
      pathPrefix: d.pathPrefix,
      stripPrefix: d.stripPrefix,
      certProvider: d.certProvider,
      entrypoint: d.entrypoint,
      service: d.service ?? undefined,
      ...domainRules(d),
    });
    return true;
  } catch (e) {
    notes.push(
      reportText("domains.refused", { host: d.host, error: reason(e) }),
    );
    return false;
  }
}

export async function rehostAppDomains(
  created: Awaited<ReturnType<typeof createApp>>,
  domains: { value: MappedDomain[] },
  primary: MappedDomain | null,
  notes: Note[],
): Promise<Map<string, string>> {
  const rehosted = new Map<string, string>();
  const rehostNotes: string[] = [];
  if (domains.value.length === 0) notes.push(reportText("domains.none"));
  if (primary) {
    const landed = await getDb()
      .select({
        id: domainsTable.id,
        name: domainsTable.name,
        certProvider: domainsTable.certProvider,
        pathPrefix: domainsTable.pathPrefix,
        stripPrefix: domainsTable.stripPrefix,
        entrypoint: domainsTable.entrypoint,
      })
      .from(domainsTable)
      .where(
        and(
          eq(domainsTable.appId, created.id),
          eq(domainsTable.isPrimary, true),
        ),
      );
    const row = landed[0];
    if (row && row.name.toLowerCase() !== primary.host) {
      await applyImportedRoute(
        created.id,
        row.id,
        importedRoute(primary),
        notes,
      );
      rehosted.set(primary.host, row.name);
      noteLeftRules(primary, row.name, notes);
      rehostNotes.push(
        primary.generated
          ? reportText("domains.temporary", {
              host: primary.host,
              address: row.name,
            })
          : reportText("domains.replaced", {
              host: primary.host,
              address: row.name,
            }),
      );
    } else if (row) {
      const patch: DomainPatch = domainRules(primary);
      const tls = temporaryAddressTls(row.name, primary);
      if (row.certProvider !== tls.certProvider)
        patch.certProvider = tls.certProvider;
      if ((row.pathPrefix ?? "") !== primary.pathPrefix)
        patch.pathPrefix = primary.pathPrefix;
      if (primary.pathPrefix && !!row.stripPrefix !== primary.stripPrefix)
        patch.stripPrefix = primary.stripPrefix;
      if ((row.entrypoint ?? "") !== tls.entrypoint)
        patch.entrypoint = tls.entrypoint;
      if (Object.keys(patch).length > 0)
        try {
          await updateDomain(row.id, patch);
        } catch (e) {
          notes.push(
            reportText("domains.settingsLost", {
              host: primary.host,
              path: primary.pathPrefix || "/",
              error: reason(e),
            }),
          );
        }
    }
  }

  const rest = domains.value.filter((d) => d !== primary);
  const refused: MappedDomain[] = [];
  for (const d of rest.filter((d) => !d.generated))
    if (!(await addExtraDomain(created.id, d, notes))) refused.push(d);

  const toRehost = [...rest.filter((d) => d.generated), ...refused];
  if (toRehost.length > 0) {
    try {
      const ip = await serverWildcardIp(await getServerById(created.serverId));
      if (!ip) throw new Error(reportText("domains.noServerAddress"));
      const landed = await addImportedDomains(
        created.id,
        toRehost.map(importedRoute),
        { slug: created.slug, ip, seed: rehosted, notes },
      );
      const wasThrowaway = new Set(
        rest.filter((d) => d.generated).map((d) => d.host),
      );
      for (const [source, host] of landed)
        if (!rehosted.has(source)) {
          rehosted.set(source, host);
          const from = toRehost.find((d) => d.host === source);
          if (from) noteLeftRules(from, host, notes);
          rehostNotes.push(
            wasThrowaway.has(source)
              ? reportText("domains.temporary", { host: source, address: host })
              : reportText("domains.replaced", { host: source, address: host }),
          );
        }
    } catch (e) {
      notes.push(reportText("domains.notRecreated", { error: reason(e) }));
    }
  }

  if (rehostNotes.length > 0) {
    const landedOn = [...new Set(rehosted.values())].join(", ");
    rehostNotes.push(
      lines(
        rehostNotes.pop(),
        reportText("domains.ownAddress", { address: landedOn }),
      ),
    );
    notes.push(...rehostNotes);
  }

  return rehosted;
}
