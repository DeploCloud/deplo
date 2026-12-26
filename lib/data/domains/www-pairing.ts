import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { newId, nowIso } from "../../ids";
import { userError } from "../../i18n/user-error";
import { isRoutableDomain } from "../../deploy/cloudflare";
import { insertDomain, loadDomainsForApp } from "../app-graph-load";
import {
  wwwCounterpart,
  deriveWwwRedirect,
  type WwwRedirect,
} from "../../www-redirect";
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
  const other = next.find((d) => d.name === counterpart);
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

export async function applyWwwRedirect(
  domain: Domain,
  mode: WwwRedirect,
  teamId: string,
): Promise<void> {
  const all = await loadDomainsForApp(domain.appId);
  const self = all.find((d) => d.id === domain.id) ?? domain;
  if (deriveWwwRedirect(self.name, all) === mode) return;
  await assertWwwRedirect(self, mode, teamId);
  const counterpart = wwwCounterpart(self.name)!;
  const other = all.find((d) => d.name === counterpart);

  if (mode === "none") {
    if (self.redirectTo) await writeRedirectTo(self.id, null);
    if (other && other.redirectTo === self.name) {
      if (other.source === "redirect") await deleteDomainRow(other.id);
      else await writeRedirectTo(other.id, null);
    }
    return;
  }

  if (mode === "toThis") {
    if (self.redirectTo) await writeRedirectTo(self.id, null);
    if (!other) {
      await insertPairedDomain(self, counterpart, {
        redirectTo: self.name,
        source: "redirect",
        teamId,
      });
    } else {
      await writeRedirectTo(other.id, self.name);
    }
    await movePrimaryToServingHost(domain.appId, self.name, counterpart);
    return;
  }

  if (!other) {
    await insertPairedDomain(self, counterpart, {
      redirectTo: null,
      source: "custom",
      teamId,
    });
  } else if (other.redirectTo) {
    await writeRedirectTo(other.id, null);
  }
  await writeRedirectTo(self.id, counterpart);
  await movePrimaryToServingHost(domain.appId, counterpart, self.name);
}

async function movePrimaryToServingHost(
  appId: string,
  servingName: string,
  redirectingName: string,
): Promise<void> {
  const rows = await loadDomainsForApp(appId);
  const redirecting = rows.find((d) => d.name === redirectingName);
  if (!redirecting?.primary) return;
  const serving = rows.find((d) => d.name === servingName);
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

export async function repointRedirects(
  appId: string,
  oldName: string,
  newName: string,
  teamId: string,
): Promise<void> {
  const all = await loadDomainsForApp(appId);
  if (all.some((d) => d.name === oldName)) return;
  const dependents = all.filter((d) => d.redirectTo === oldName);
  if (dependents.length === 0) return;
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
  }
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
  },
): Promise<void> {
  await assertPairable(name, opts.teamId);
  const status = await checkDomainDns(
    name,
    await appServerAddresses(from.appId),
  );
  const certProvider = await certProviderForDnsWithinQuota(
    opts.teamId,
    status,
    from.certProvider ?? "none",
  );
  await assertTeamLetsencryptQuota(opts.teamId, certProvider);
  await insertDomain(getDb(), {
    id: newId("dom"),
    appId: from.appId,
    name,
    status,
    primary: false,
    redirectTo: opts.redirectTo,
    ssl:
      certProvider !== "none" &&
      isRoutableDomain({ status, proxied: from.proxied }),
    source: opts.source,
    port: from.port ?? null,
    ...(from.entrypoint ? { entrypoint: from.entrypoint } : {}),
    certProvider,
    ...(from.service ? { service: from.service } : {}),
    ...(from.proxied ? { proxied: true } : {}),
    securityHeaders: from.securityHeaders,
    ...(from.corsOrigins?.length ? { corsOrigins: from.corsOrigins } : {}),
    createdAt: nowIso(),
  });
}
