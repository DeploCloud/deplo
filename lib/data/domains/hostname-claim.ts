import "server-only";

import { and, eq, isNotNull, ne, or, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { newId } from "../../ids";
import { userError } from "../../i18n/user-error";
import { requireActiveTeamId } from "../../membership";
import {
  domainScheme,
  isPanelFallbackHost,
  wildcardDomain,
  randomWord,
  wildcardEmbeddedIp,
} from "../../deploy/domains";
import { publicBaseUrl } from "../../public-url";
import type { CertProvider } from "../../types/domain";
import { generatedDomainZone } from "../instance-settings/generated-zone";
import { assertCertificateGranted } from "../certificates/coverage";

export const DOMAIN_RE = /^(?!:\/\/)([a-zA-Z0-9-_]+\.)+[a-zA-Z]{2,}$/;

export function normalizePreferredHost(raw: string | null | undefined): string {
  return (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
}

export function isHostnameClaim(raw: string | null | undefined): boolean {
  const host = normalizePreferredHost(raw);
  return (
    host !== "" && DOMAIN_RE.test(host) && wildcardEmbeddedIp(host) == null
  );
}

// exceptAppId: an app about to move into teamId, whose own rows go with it.
export async function assertHostnameNotAnotherTeams(
  name: string,
  teamId: string,
  exceptDomainId: string | null,
  exceptAppId: string | null = null,
): Promise<void> {
  const rows = await getDb()
    .select({
      id: domainsTable.id,
      appId: domainsTable.appId,
      teamId: appsTable.teamId,
    })
    .from(domainsTable)
    .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId))
    .where(eq(domainsTable.name, name));
  if (
    rows.some(
      (r) =>
        r.id !== exceptDomainId &&
        r.appId !== exceptAppId &&
        r.teamId !== teamId,
    )
  )
    throw userError("domains.claim.otherTeam", { name });
  // A preview host never enters domains, so another team's claim on that zone lives on its preview base.
  for (const base of await foreignPreviewBases(teamId, exceptAppId))
    if (name === base || name.endsWith(`.${base}`))
      throw userError("domains.claim.otherTeamPreview", { name });
  await assertCertificateGranted(name, teamId);
}

async function foreignPreviewBases(
  teamId: string,
  exceptAppId: string | null = null,
): Promise<string[]> {
  const rows = await getDb()
    .select({ base: appsTable.previewBaseDomain })
    .from(appsTable)
    .where(
      and(
        ne(appsTable.teamId, teamId),
        isNotNull(appsTable.previewBaseDomain),
        exceptAppId ? ne(appsTable.id, exceptAppId) : undefined,
      ),
    );
  return [
    ...new Set(
      rows.map((r) => (r.base ?? "").trim().toLowerCase()).filter(Boolean),
    ),
  ];
}

export function isPanelHost(name: string): boolean {
  let own: string | null = null;
  try {
    const url = publicBaseUrl();
    own = url ? new URL(url).hostname.toLowerCase() : null;
  } catch {}
  return name === own || isPanelFallbackHost(name);
}

export function assertNotPanelHost(name: string): void {
  if (isPanelHost(name))
    throw userError("domains.claim.panelAddress", { name });
}

/** The gate every writer of `domains.name` passes: not the panel's address, not another team's hostname or preview zone. */
export async function assertHostnameClaimable(
  name: string,
  teamId: string,
  exceptDomainId: string | null = null,
): Promise<void> {
  assertNotPanelHost(name);
  await assertHostnameNotAnotherTeams(name, teamId, exceptDomainId);
}

export async function hostnameClaimable(
  name: string,
  teamId: string,
): Promise<boolean> {
  return assertHostnameClaimable(name, teamId).then(
    () => true,
    () => false,
  );
}

// For the writers that run inside a create or an import: the claim is the app's team, not the caller's.
export async function appTeamId(appId: string): Promise<string> {
  const [row] = await getDb()
    .select({ teamId: appsTable.teamId })
    .from(appsTable)
    .where(eq(appsTable.id, appId))
    .limit(1);
  if (!row) throw userError("apps.notFound");
  return row.teamId;
}

export async function assertPreviewBaseNotAnotherTeams(
  base: string,
  teamId: string,
  exceptAppId: string | null = null,
): Promise<void> {
  const clean = base.trim().toLowerCase();
  if (!clean) return;
  const rows = await getDb()
    .select({
      name: domainsTable.name,
      appId: domainsTable.appId,
      teamId: appsTable.teamId,
    })
    .from(domainsTable)
    .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId));
  const sameZone = (a: string, b: string) =>
    a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
  const taken =
    rows.some(
      (r) =>
        r.teamId !== teamId &&
        r.appId !== exceptAppId &&
        sameZone(r.name.toLowerCase(), clean),
    ) ||
    (await foreignPreviewBases(teamId, exceptAppId)).some((b) =>
      sameZone(b, clean),
    );
  if (taken) throw userError("domains.claim.previewBaseTaken", { base: clean });
}

export async function domainNameExists(
  name: string,
  pathPrefix?: string,
): Promise<boolean> {
  const rows = await getDb()
    .select({ teamId: appsTable.teamId, pathPrefix: domainsTable.pathPrefix })
    .from(domainsTable)
    .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId))
    .where(eq(domainsTable.name, name));
  if (rows.length === 0) return false;
  if (pathPrefix === undefined) return true;
  const teamId = await requireActiveTeamId();
  return rows.some(
    (r) => r.teamId !== teamId || (r.pathPrefix ?? "") === pathPrefix,
  );
}

export async function uniqueAutoDomainName(
  label: string,
  ip: string,
): Promise<string> {
  const zone = await generatedDomainZone();
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = wildcardDomain(label, randomWord(), ip, zone);
    if (!(await domainNameExists(candidate))) return candidate;
  }
  return wildcardDomain(
    label,
    `${randomWord()}-${newId("").slice(1, 5)}`,
    ip,
    zone,
  );
}

/** Where an app here answers for this hostname, or null. Unscoped on purpose: the caller is the public page a stopped app is served with. */
export async function hostnameServedAt(raw: string): Promise<string | null> {
  const host = normalizePreferredHost(raw).replace(/:\d+$/, "");
  if (!host) return null;
  if (isPanelHost(host)) return `https://${host}`;
  const claimed = await getDb()
    .select({
      certProvider: domainsTable.certProvider,
      proxied: domainsTable.proxied,
      tunnel: domainsTable.tunnel,
    })
    .from(domainsTable)
    .where(sql`lower(${domainsTable.name}) = ${host}`)
    .limit(1);
  if (claimed[0]) {
    const { certProvider, proxied, tunnel } = claimed[0];
    const scheme = domainScheme({
      certProvider: (certProvider ?? undefined) as CertProvider | undefined,
      proxied: proxied || tunnel,
    });
    return `${scheme}://${host}`;
  }
  // A preview host never enters `domains`: it is built straight into a router under the app's base.
  const base = sql`lower(trim(${appsTable.previewBaseDomain}))`;
  const preview = await getDb()
    .select({ id: appsTable.id })
    .from(appsTable)
    .where(
      and(
        isNotNull(appsTable.previewBaseDomain),
        sql`${base} <> ''`,
        sql`(${host} = ${base} or right(${host}, length(${base}) + 1) = '.' || ${base})`,
      ),
    )
    .limit(1);
  return preview.length > 0 ? `https://${host}` : null;
}

/** DEP-279: the address belongs to a suspended App or an App of a suspended team, so the fallback is the neutral page. */
export async function hostnameIsSuspended(raw: string): Promise<boolean> {
  const host = normalizePreferredHost(raw).replace(/:\d+$/, "");
  if (!host) return false;
  const suspended = and(
    eq(teamsTable.id, appsTable.teamId),
    or(isNotNull(teamsTable.suspendedAt), isNotNull(appsTable.suspendedAt)),
  );
  const claimed = await getDb()
    .select({ id: domainsTable.id })
    .from(domainsTable)
    .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId))
    .innerJoin(teamsTable, suspended)
    .where(sql`lower(${domainsTable.name}) = ${host}`)
    .limit(1);
  if (claimed.length > 0) return true;
  const base = sql`lower(trim(${appsTable.previewBaseDomain}))`;
  const preview = await getDb()
    .select({ id: appsTable.id })
    .from(appsTable)
    .innerJoin(teamsTable, suspended)
    .where(
      and(
        isNotNull(appsTable.previewBaseDomain),
        sql`${base} <> ''`,
        sql`(${host} = ${base} or right(${host}, length(${base}) + 1) = '.' || ${base})`,
      ),
    )
    .limit(1);
  return preview.length > 0;
}
