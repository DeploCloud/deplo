import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { newId, nowIso } from "../../ids";
import { userError } from "../../i18n/user-error";
import { isRoutableDomain } from "../../deploy/cloudflare";
import { messageOf } from "../../utils";
import { insertDomain, loadDomainsForApp } from "../app-graph-load";
import {
  deleteReleasedDns,
  provisionDomainDns,
  rememberDomainDns,
  swapDomainDns,
  takeDomainDns,
  undoProvision,
  type ProvisionedDns,
} from "../dns-providers/provision";
import { resyncServerTunnel } from "../dns-providers/tunnels";
import {
  wwwCounterpart,
  deriveWwwRedirect,
  hostRow,
  type WwwRedirect,
} from "../../domains/www-redirect";
import type { Domain } from "../../types/domain";
import {
  assertHostnameClaimable,
  domainNameExists,
  hostnameClaimable,
} from "./hostname-claim";
import { appServerAddresses, checkDomainDns } from "./dns-check";
import {
  assertTeamLetsencryptQuota,
  certProviderForDnsWithinQuota,
} from "./letsencrypt-quota";

/** Every refusal of `applyWwwRedirect`, for before the domain it pairs is saved. `was` is its name until now. */
export async function assertWwwRedirect(
  domain: Pick<Domain, "appId" | "name" | "pathPrefix" | "certProvider"> & {
    id?: string;
  },
  mode: WwwRedirect,
  teamId: string,
  was: string = domain.name,
): Promise<void> {
  const all = await loadDomainsForApp(domain.appId);
  const next = all.map((d) => (d.id === domain.id ? { ...d, ...domain } : d));
  if (deriveWwwRedirect(domain.name, next) === mode) return;
  const counterpart = wwwCounterpart(domain.name);
  if (!counterpart)
    throw userError("domains.www.noVariant", { name: domain.name });
  if ((domain.pathPrefix ?? "").trim() && deriveWwwRedirect(was, all) !== mode)
    throw userError("domains.www.pathRoute", {
      name: domain.name,
      path: domain.pathPrefix ?? "",
    });
  if (mode === "none") return;
  const other = hostRow(next, counterpart);
  if (other) {
    if (mode === "toThis" && (other.pathPrefix ?? "").trim())
      throw userError("domains.www.counterpartPath", {
        name: counterpart,
        path: other.pathPrefix ?? "",
      });
    return;
  }
  await assertPairable(counterpart, teamId);
  const counted = all.some(
    (d) => d.id === domain.id && d.certProvider === "letsencrypt",
  );
  await assertTeamLetsencryptQuota(
    teamId,
    domain.certProvider ?? "none",
    counted ? 1 : 2,
  );
}

async function assertPairable(name: string, teamId: string): Promise<void> {
  if (await domainNameExists(name))
    throw userError("domains.claim.otherApp", { name });
  await assertHostnameClaimable(name, teamId);
}

/** Returns what it could not clean up in Cloudflare, if anything. */
export async function applyWwwRedirect(
  domain: Domain,
  mode: WwwRedirect,
  teamId: string,
  userId: string | null,
): Promise<string | null> {
  const all = await loadDomainsForApp(domain.appId);
  const self = all.find((d) => d.id === domain.id) ?? domain;
  if (deriveWwwRedirect(self.name, all) === mode) return null;
  await assertWwwRedirect(self, mode, teamId);
  const counterpart = wwwCounterpart(self.name)!;
  const other = hostRow(all, counterpart);

  if (mode === "none") {
    if (self.redirectTo) await writeRedirectTo(self.id, null);
    if (other && other.redirectTo === self.name) {
      if (other.source === "redirect") {
        const held = await takeDomainDns([other.id]);
        await deleteDomainRow(other.id);
        return deleteReleasedDns(held);
      }
      await writeRedirectTo(other.id, null);
    }
    return null;
  }

  if (mode === "toThis") {
    if (self.redirectTo) await writeRedirectTo(self.id, null);
    if (!other) {
      await insertPairedDomain(self, counterpart, {
        redirectTo: self.name,
        source: "redirect",
        teamId,
        userId,
      });
    } else {
      await writeRedirectTo(other.id, self.name);
    }
    await movePrimaryToServingHost(domain.appId, self.name, counterpart);
    return null;
  }

  if (!other) {
    await insertPairedDomain(self, counterpart, {
      redirectTo: null,
      source: "custom",
      teamId,
      userId,
    });
  } else if (other.redirectTo) {
    await writeRedirectTo(other.id, null);
  }
  await writeRedirectTo(self.id, counterpart);
  await movePrimaryToServingHost(domain.appId, counterpart, self.name);
  return null;
}

async function movePrimaryToServingHost(
  appId: string,
  servingName: string,
  redirectingName: string,
): Promise<void> {
  const rows = await loadDomainsForApp(appId);
  const redirecting = hostRow(rows, redirectingName);
  if (!redirecting?.primary) return;
  const serving = hostRow(rows, servingName);
  if (!serving) return;
  await getDb().transaction(async (tx) => {
    await tx
      .update(domainsTable)
      .set({ isPrimary: false })
      .where(
        and(eq(domainsTable.appId, appId), eq(domainsTable.isPrimary, true)),
      );
    await tx
      .update(domainsTable)
      .set({ isPrimary: true })
      .where(eq(domainsTable.id, serving.id));
  });
}

/** Returns what it could not clean up in Cloudflare, if anything. */
export async function repointRedirects(
  appId: string,
  oldName: string,
  newName: string,
  teamId: string,
  userId: string | null = null,
): Promise<string | null> {
  const all = await loadDomainsForApp(appId);
  if (all.some((d) => d.name === oldName)) return null;
  const dependents = all.filter((d) => d.redirectTo === oldName);
  if (dependents.length === 0) return null;
  const problems: string[] = [];
  const nextCounterpart = wwwCounterpart(newName);
  for (const dep of dependents) {
    const rename =
      dep.source === "redirect" &&
      dep.name === wwwCounterpart(oldName) &&
      nextCounterpart != null &&
      nextCounterpart !== dep.name &&
      !(await domainNameExists(nextCounterpart)) &&
      (await hostnameClaimable(nextCounterpart, teamId));
    if (!rename) {
      await writeRedirectTo(dep.id, newName);
      continue;
    }
    let dns: ProvisionedDns | null;
    try {
      dns = await provisionDomainDns({
        appId,
        hostname: nextCounterpart!,
        teamId,
        userId,
        tunnel: dep.tunnel === true,
        proxied: dep.proxied === true,
      });
    } catch (e) {
      // Without its record the new name would not answer: the old one stays, and points at the renamed domain.
      problems.push(messageOf(e));
      await writeRedirectTo(dep.id, newName);
      continue;
    }
    try {
      const status = await checkDomainDns(
        nextCounterpart!,
        await appServerAddresses(appId),
      );
      await getDb()
        .update(domainsTable)
        .set({
          name: nextCounterpart!,
          redirectTo: newName,
          status,
          ssl:
            (dep.certProvider ?? "letsencrypt") !== "none" &&
            isRoutableDomain({ status, proxied: dep.proxied }),
        })
        .where(eq(domainsTable.id, dep.id));
    } catch (e) {
      if (dns) await undoProvision(dns);
      throw e;
    }
    const left = await swapDomainDns(dep.id, dep.name, dns);
    if (left) problems.push(left);
  }
  return problems.length > 0 ? problems.join("; ") : null;
}

async function writeRedirectTo(
  id: string,
  target: string | null,
): Promise<void> {
  await getDb()
    .update(domainsTable)
    .set({ redirectTo: target })
    .where(eq(domainsTable.id, id));
}

async function deleteDomainRow(id: string): Promise<void> {
  await getDb().delete(domainsTable).where(eq(domainsTable.id, id));
}

async function insertPairedDomain(
  from: Domain,
  name: string,
  opts: {
    redirectTo: string | null;
    source: "redirect" | "custom";
    teamId: string;
    userId: string | null;
  },
): Promise<void> {
  await assertPairable(name, opts.teamId);
  const tunnel = from.tunnel === true;
  let proxied = from.proxied === true;
  let dns: ProvisionedDns | null = null;
  try {
    dns = await provisionDomainDns({
      appId: from.appId,
      hostname: name,
      teamId: opts.teamId,
      userId: opts.userId,
      tunnel,
      proxied,
    });
  } catch (e) {
    if (tunnel) throw e;
    // Often a record of theirs already on that name: added without one, its own DNS status says what to change.
    proxied = false;
    console.warn(`[deplo] no DNS record for ${name}: ${messageOf(e)}`);
  }
  const id = newId("dom");
  try {
    const status = await checkDomainDns(
      name,
      await appServerAddresses(from.appId),
    );
    const certProvider = tunnel
      ? "cloudflare"
      : await certProviderForDnsWithinQuota(
          opts.teamId,
          status,
          from.certProvider ?? "none",
        );
    await assertTeamLetsencryptQuota(opts.teamId, certProvider);
    await insertDomain(getDb(), {
      id,
      appId: from.appId,
      name,
      status,
      primary: false,
      redirectTo: opts.redirectTo,
      ssl: certProvider !== "none" && isRoutableDomain({ status, proxied }),
      source: opts.source,
      port: from.port ?? null,
      ...(from.entrypoint ? { entrypoint: from.entrypoint } : {}),
      certProvider,
      ...(from.service ? { service: from.service } : {}),
      ...(proxied ? { proxied: true } : {}),
      ...(tunnel ? { tunnel: true } : {}),
      securityHeaders: from.securityHeaders,
      ...(from.corsOrigins?.length ? { corsOrigins: from.corsOrigins } : {}),
      createdAt: nowIso(),
    });
  } catch (e) {
    if (dns) await undoProvision(dns);
    throw e;
  }
  if (!dns) return;
  await rememberDomainDns(id, dns);
  if (dns.tunnelRowId) await resyncServerTunnel(dns.tunnelRowId);
}
