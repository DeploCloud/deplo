import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import {
  domains as domainsTable,
  domainMiddlewares as domainMiddlewaresTable,
  domainCorsOrigins as domainCorsOriginsTable,
} from "../../db/schema/control-plane/domains";
import { actorName } from "../../auth/current-user";
import { newId, nowIso } from "../../ids";
import { userError } from "../../i18n/user-error";
import { requireActiveTeamId } from "../../membership";
import { isRoutableDomain } from "../../deploy/cloudflare";
import { portFor } from "../../deploy/ports";
import { usesComposeStack } from "../../utils";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import {
  insertDomain,
  loadDomain,
  loadDomainsForApp,
  loadDomainsForApps,
  loadAppGraph,
  appScopeWhere,
} from "../app-graph-load";
import {
  domainToRow,
  domainMiddlewaresToRows,
  domainCorsOriginsToRows,
} from "../app-graph-rows/domain";
import { appCapabilitiesForTeam, requireAppCapability } from "../node-access";
import { withKeyedLock } from "../keyed-mutex";
import { followSuspendedHosts } from "../team-lifecycle/suspended-page";
import type { WwwRedirect } from "../../domains/www-redirect";
import type {
  CertProvider,
  Domain,
  DomainEntrypoint,
} from "../../types/domain";
import { assertContainerPort } from "../apps/ports";
import { DOMAIN_RE, assertHostnameClaimable } from "./hostname-claim";
import { appServerAddresses, checkDomainDns } from "./dns-check";
import {
  assertTeamLetsencryptQuota,
  certProviderForDnsWithinQuota,
} from "./letsencrypt-quota";
import {
  normalizeCorsOrigins,
  normalizeMiddlewares,
  normalizePath,
  resolveApp,
} from "./route-config";
import { syncProductionUrl, successorPrimary } from "./primary-domain";
import {
  applyWwwRedirect,
  assertWwwRedirect,
  repointRedirects,
} from "./www-pairing";
import {
  managedDnsDomainIds,
  provisionDomainDns,
  deleteReleasedDns,
  takeDomainDns,
  rememberDomainDns,
  swapDomainDns,
  undoProvision,
  type ProvisionedDns,
} from "../dns-providers/provision";
import { resyncServerTunnel } from "../dns-providers/tunnels";
import {
  recordSwitchKind,
  settleRecordSwitch,
  switchDomainRecord,
} from "./record-switch";

export async function listDomains(
  appId?: string,
): Promise<
  (Domain & { serviceName: string; appSlug: string; autoDns: boolean })[]
> {
  const teamId = await requireActiveTeamId();
  const scopedApps = await getDb()
    .select({
      id: appsTable.id,
      name: appsTable.name,
      slug: appsTable.slug,
      folderId: appsTable.folderId,
      projectId: appsTable.projectId,
      environmentId: appsTable.environmentId,
    })
    .from(appsTable)
    .where(and(eq(appsTable.teamId, teamId), appScopeWhere()));
  const reach = await appCapabilitiesForTeam(
    teamId,
    scopedApps.map((p) => ({
      id: p.id,
      folderId: p.folderId ?? null,
      projectId: p.projectId ?? null,
      environmentId: p.environmentId ?? null,
    })),
  );
  const teamApps = new Map(
    scopedApps
      .filter((p) => (reach.get(p.id)?.length ?? 0) > 0)
      .map((p) => [p.id, p] as const),
  );
  const ids = appId
    ? teamApps.has(appId)
      ? [appId]
      : []
    : [...teamApps.keys()];
  const domains = await loadDomainsForApps(ids);
  const managed = await managedDnsDomainIds(domains.map((d) => d.id));
  return domains
    .sort((a, b) => Number(b.primary) - Number(a.primary))
    .map((x) => {
      const p = teamApps.get(x.appId);
      return {
        ...x,
        serviceName: p?.name ?? "",
        appSlug: p?.slug ?? "",
        autoDns: managed.has(x.id),
      };
    });
}

export interface DomainConfig {
  port?: number | null;
  entrypoint?: DomainEntrypoint;
  certProvider?: CertProvider;
  middlewares?: string[];
  securityHeaders?: boolean;
  corsOrigins?: string[];
  pathPrefix?: string;
  stripPrefix?: boolean;
  service?: string;
  www?: WwwRedirect;
  proxied?: boolean;
  tunnel?: boolean;
}

export async function addDomain(
  appId: string,
  name: string,
  config: DomainConfig = {},
): Promise<Domain> {
  // Check-then-write: one hostname at a time is what closes the race between two teams adding the same name.
  return withKeyedLock(`domain:${cleanHost(name)}`, () =>
    addDomainUnlocked(appId, name, config),
  );
}

async function addDomainUnlocked(
  appId: string,
  name: string,
  config: DomainConfig,
): Promise<Domain> {
  const { membership, userId } = await requireAppCapability(
    appId,
    "manage_domains",
  );
  const actor = await actorName();
  const clean = cleanHost(name);
  if (!DOMAIN_RE.test(clean)) throw userError("domains.nameInvalid");
  assertContainerPort(config.port);
  const project = await loadAppGraph(appId);
  if (!project || project.teamId !== membership.teamId)
    throw userError("apps.notFound");
  const isCompose = usesComposeStack(project);

  const pathPrefix = normalizePath(config.pathPrefix);
  const dup = await getDb()
    .select({ id: domainsTable.id })
    .from(domainsTable)
    .where(
      and(
        eq(domainsTable.name, clean),
        eq(sql`coalesce(${domainsTable.pathPrefix}, '')`, pathPrefix),
      ),
    )
    .limit(1);
  if (dup.length > 0)
    throw userError(
      pathPrefix ? "domains.pathAlreadyAdded" : "domains.alreadyAdded",
    );
  await assertHostnameClaimable(clean, membership.teamId);

  const shared = await hostnameServedBy(clean);
  const service = resolveApp(config.service, project, isCompose);
  if (isCompose && config.port == null) throw userError("domains.portRequired");
  const middlewares = normalizeMiddlewares(config.middlewares);
  const corsOrigins = normalizeCorsOrigins(config.corsOrigins);
  const tunnel = shared ? shared.tunnel === true : config.tunnel === true;
  await assertTeamLetsencryptQuota(
    membership.teamId,
    tunnel ? "cloudflare" : (config.certProvider ?? "none"),
  );

  if (config.www && config.www !== "none" && !tunnel)
    await assertWwwRedirect(
      { appId, name: clean, pathPrefix, certProvider: config.certProvider },
      config.www,
      membership.teamId,
    );

  const stripPrefix = Boolean(pathPrefix && config.stripPrefix);
  const existing = await loadDomainsForApp(appId);
  const isFirst = existing.length === 0;
  const sibling = existing.find((d) => d.name === clean && isRoutableDomain(d));
  const proxied = config.proxied === true || tunnel;
  const dns = await provisionDomainDns({
    appId,
    hostname: clean,
    teamId: membership.teamId,
    userId,
    tunnel,
    proxied,
  });
  const status =
    sibling?.status ??
    (await checkDomainDns(clean, await appServerAddresses(appId)));
  const certProvider = tunnel
    ? "cloudflare"
    : await certProviderForDnsWithinQuota(
        membership.teamId,
        status,
        config.certProvider ?? "none",
      );
  const domain: Domain = {
    id: newId("dom"),
    appId,
    name: clean,
    status,
    primary: isFirst,
    redirectTo: null,
    // Deplo wrote its records itself: routed at once, so its certificate is ordered now.
    ssl: sibling ? sibling.ssl : isRoutableDomain({ status, proxied }),
    port: config.port ?? portFor(project!),
    ...(config.entrypoint && !tunnel ? { entrypoint: config.entrypoint } : {}),
    certProvider,
    ...(middlewares.length ? { middlewares } : {}),
    securityHeaders: config.securityHeaders ?? true,
    ...(corsOrigins.length ? { corsOrigins } : {}),
    ...(pathPrefix ? { pathPrefix } : {}),
    ...(stripPrefix ? { stripPrefix } : {}),
    ...(service ? { service } : {}),
    ...(proxied ? { proxied: true } : {}),
    ...(tunnel ? { tunnel: true } : {}),
    createdAt: nowIso(),
  };
  try {
    await insertDomain(getDb(), domain);
  } catch (e) {
    if (dns) await undoProvision(dns);
    throw e;
  }
  if (dns) {
    await rememberDomainDns(domain.id, dns);
    // Two added at once each wrote the tunnel's routes without the other.
    if (dns.tunnelRowId) await resyncServerTunnel(dns.tunnelRowId);
  }
  if (config.www && config.www !== "none" && !tunnel)
    await applyWwwRedirect(domain, config.www, membership.teamId, userId);
  await syncProductionUrl(appId);
  await followSuspendedHosts([clean]);
  await recordActivity(
    "domain",
    activityText("domains.added", {
      domain: clean,
      dns: dnsKind(dns, tunnel),
    }),
    actor,
    appId,
  );
  return domain;
}

/** The other paths on this hostname: one DNS record serves them all, so a new one is served the same way. */
async function hostnameServedBy(
  name: string,
): Promise<{ tunnel: boolean | null } | undefined> {
  const [row] = await getDb()
    .select({ tunnel: domainsTable.tunnel })
    .from(domainsTable)
    .where(eq(domainsTable.name, name))
    .limit(1);
  return row;
}

function cleanHost(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
}

function dnsKind(dns: ProvisionedDns | null, tunnel: boolean): string {
  if (tunnel) return "tunnel";
  return dns?.created ? "created" : "none";
}

export interface DomainPatch {
  name?: string;
  port?: number | null;
  certProvider?: CertProvider;
  middlewares?: string[];
  securityHeaders?: boolean;
  corsOrigins?: string[];
  pathPrefix?: string;
  stripPrefix?: boolean;
  service?: string;
  www?: WwwRedirect;
  entrypoint?: DomainEntrypoint | null;
  proxied?: boolean;
  tunnel?: boolean;
}

export async function updateDomain(
  id: string,
  patch: DomainPatch,
): Promise<string> {
  return withKeyedLock(`domain:${cleanHost(patch.name ?? "") || id}`, () =>
    updateDomainUnlocked(id, patch),
  );
}

async function updateDomainUnlocked(
  id: string,
  patch: DomainPatch,
): Promise<string> {
  const actor = await actorName();
  const current = await loadDomain(id);
  if (!current) throw userError("notFound");
  const { membership, userId } = await requireAppCapability(
    current.appId,
    "manage_domains",
  );
  const project = await loadAppGraph(current.appId);
  if (!project || project.teamId !== membership.teamId)
    throw userError("apps.notFound");

  assertContainerPort(patch.port);
  const isCompose = usesComposeStack(project);

  let nextName = current.name;
  if (patch.name !== undefined) {
    nextName = cleanHost(patch.name);
    if (!DOMAIN_RE.test(nextName)) throw userError("domains.nameInvalid");
  }
  const renamed = nextName !== current.name;
  const nextPath =
    patch.pathPrefix !== undefined
      ? normalizePath(patch.pathPrefix)
      : (current.pathPrefix ?? "");
  const nextApp =
    patch.service !== undefined
      ? resolveApp(patch.service, project, isCompose)
      : (current.service ?? null);
  const nextPort =
    patch.port !== undefined ? patch.port : (current.port ?? null);
  if (isCompose) {
    if (!nextApp) throw userError("domains.route.containerRequired");
    if (nextPort == null) throw userError("domains.portRequired");
  }
  const dup = await getDb()
    .select({ id: domainsTable.id })
    .from(domainsTable)
    .where(
      and(
        eq(domainsTable.name, nextName),
        eq(sql`coalesce(${domainsTable.pathPrefix}, '')`, nextPath),
      ),
    );
  if (dup.some((x) => x.id !== id))
    throw userError(
      nextPath ? "domains.pathAlreadyAdded" : "domains.alreadyAdded",
    );
  // A rename is the other way onto another team's hostname, so it gets the same refusal addDomain makes.
  await assertHostnameClaimable(nextName, membership.teamId, id);

  const next: Domain = { ...current, name: nextName };
  if (patch.port !== undefined) next.port = patch.port ?? undefined;
  if (patch.entrypoint !== undefined)
    next.entrypoint = patch.entrypoint ?? undefined;
  if (patch.certProvider !== undefined) next.certProvider = patch.certProvider;
  if (patch.middlewares !== undefined) {
    const mws = normalizeMiddlewares(patch.middlewares);
    next.middlewares = mws.length ? mws : undefined;
  }
  if (patch.securityHeaders !== undefined)
    next.securityHeaders = patch.securityHeaders;
  if (patch.corsOrigins !== undefined) {
    const origins = normalizeCorsOrigins(patch.corsOrigins);
    next.corsOrigins = origins.length ? origins : undefined;
  }
  if (patch.pathPrefix !== undefined) next.pathPrefix = nextPath || undefined;
  if (patch.stripPrefix !== undefined || patch.pathPrefix !== undefined) {
    const effPath =
      patch.pathPrefix !== undefined ? nextPath : (current.pathPrefix ?? "");
    const strip =
      Boolean(effPath) && (patch.stripPrefix ?? current.stripPrefix ?? false);
    next.stripPrefix = strip ? true : undefined;
  }
  if (patch.service !== undefined) next.service = nextApp ?? undefined;
  // The form sends the switch on every save: only a flip may decide the route again.
  if (
    patch.proxied !== undefined &&
    patch.proxied !== (current.proxied === true)
  ) {
    next.proxied = patch.proxied || undefined;
    next.ssl = isRoutableDomain(next);
  }
  const wasTunnel = current.tunnel === true;
  const shared = renamed ? await hostnameServedBy(nextName) : undefined;
  const tunnel = shared ? shared.tunnel === true : (patch.tunnel ?? wasTunnel);
  // A tunnel decides its own HTTPS and proxying; the edit form does not offer them.
  if (tunnel) {
    next.tunnel = true;
    next.proxied = true;
    next.ssl = true;
    next.entrypoint = undefined;
    next.certProvider = wasTunnel ? current.certProvider : "cloudflare";
  } else if (wasTunnel) {
    next.tunnel = undefined;
    next.proxied = patch.proxied || undefined;
    next.entrypoint = undefined;
    if (next.certProvider === "cloudflare") next.certProvider = "letsencrypt";
  }
  // An absent provider already reads as letsencrypt, so only a real switch counts against the cap.
  if (
    next.certProvider === "letsencrypt" &&
    (current.certProvider ?? "letsencrypt") !== "letsencrypt"
  )
    await assertTeamLetsencryptQuota(membership.teamId, "letsencrypt");
  if (patch.www !== undefined)
    await assertWwwRedirect(next, patch.www, membership.teamId, current.name);
  const dns = renamed
    ? await provisionDomainDns({
        appId: current.appId,
        hostname: nextName,
        teamId: membership.teamId,
        userId,
        tunnel,
        proxied: next.proxied === true,
      })
    : null;
  // Same name, another way to serve it: the record Deplo holds in Cloudflare follows.
  const switched = !renamed
    ? await switchDomainRecord(current, project.serverId, {
        tunnel,
        proxied: next.proxied === true,
      })
    : null;
  if (renamed || switched?.tunnelChanged) {
    next.status = await checkDomainDns(
      nextName,
      await appServerAddresses(current.appId),
    );
    next.ssl = tunnel || isRoutableDomain(next);
  }
  if (renamed) {
    const chosen =
      patch.certProvider !== undefined &&
      patch.certProvider !== current.certProvider;
    if (!chosen)
      next.certProvider = await certProviderForDnsWithinQuota(
        membership.teamId,
        next.status,
        next.certProvider,
      );
  }
  const writeEdit = getDb().transaction(async (tx) => {
    await tx
      .update(domainsTable)
      .set(domainToRow(next))
      .where(eq(domainsTable.id, id));
    await tx
      .delete(domainMiddlewaresTable)
      .where(eq(domainMiddlewaresTable.domainId, id));
    const mwRows = domainMiddlewaresToRows(next);
    if (mwRows.length > 0)
      await tx.insert(domainMiddlewaresTable).values(mwRows);
    await tx
      .delete(domainCorsOriginsTable)
      .where(eq(domainCorsOriginsTable.domainId, id));
    const corsRows = domainCorsOriginsToRows(next);
    if (corsRows.length > 0)
      await tx.insert(domainCorsOriginsTable).values(corsRows);
  });
  try {
    await writeEdit;
  } catch (e) {
    if (dns) await undoProvision(dns);
    throw e;
  }
  const dom = next;
  const warnings: (string | null)[] = [];
  if (renamed) warnings.push(await swapDomainDns(id, current.name, dns));
  if (switched) await settleRecordSwitch(switched);
  if (renamed)
    warnings.push(
      await repointRedirects(
        dom.appId,
        current.name,
        dom.name,
        membership.teamId,
        userId,
      ),
    );
  if (patch.www !== undefined)
    warnings.push(
      await applyWwwRedirect(dom, patch.www, membership.teamId, userId),
    );
  await syncProductionUrl(dom.appId);
  await followSuspendedHosts([current.name, dom.name]);
  await recordActivity(
    "domain",
    activityText(renamed ? "domains.renamed" : "domains.updated", {
      from: current.name,
      domain: dom.name,
      switch: recordSwitchKind(switched),
      warning: warnings.filter(Boolean).join("; ") || "none",
    }),
    actor,
    dom.appId,
  );
  return dom.appId;
}

export async function removeDomain(id: string): Promise<string> {
  const actor = await actorName();
  const dom = await loadDomain(id);
  if (!dom) throw userError("notFound");
  await requireAppCapability(dom.appId, "manage_domains");
  const rest = (await loadDomainsForApp(dom.appId)).filter((d) => d.id !== id);
  // Another path of this hostname still answers: what redirects to it stays.
  const hostStays = rest.some((d) => d.name === dom.name);
  const dependents = hostStays
    ? []
    : rest.filter((d) => d.redirectTo === dom.name);
  const orphaned = dependents.filter((d) => d.source === "redirect");
  const freed = dependents.filter((d) => d.source !== "redirect");
  const heldDns = await takeDomainDns([dom, ...orphaned].map((d) => d.id));
  const heir = dom.primary
    ? successorPrimary(
        rest.filter((d) => !d.redirectTo || freed.includes(d)),
        dom,
      )
    : null;
  // The succession rides in the delete's own transaction: half-applied would leave the canonical host undefined.
  await getDb().transaction(async (tx) => {
    await tx.delete(domainsTable).where(eq(domainsTable.id, id));
    for (const d of orphaned)
      await tx.delete(domainsTable).where(eq(domainsTable.id, d.id));
    for (const d of freed)
      await tx
        .update(domainsTable)
        .set({ redirectTo: null })
        .where(eq(domainsTable.id, d.id));
    if (heir)
      await tx
        .update(domainsTable)
        .set({ isPrimary: true })
        .where(eq(domainsTable.id, heir.id));
  });
  await syncProductionUrl(dom.appId);
  const dnsWarning = await deleteReleasedDns(heldDns);
  await recordActivity(
    "domain",
    activityText("domains.removed", {
      domain: dom.name,
      warning: dnsWarning || "none",
    }),
    actor,
    dom.appId,
  );
  return dom.appId;
}
