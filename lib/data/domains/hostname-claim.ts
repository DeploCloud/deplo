import "server-only";

import { and, eq, isNotNull, ne, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { newId } from "../../ids";
import { requireActiveTeamId } from "../../membership";
import {
  isPanelFallbackHost,
  wildcardDomain,
  randomWord,
  wildcardEmbeddedIp,
} from "../../deploy/domains";
import { publicBaseUrl } from "../../public-url";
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
    throw new Error(
      `${name} is already routed by another team on this Deplo. A hostname belongs to one team.`,
    );
  // A preview host never enters domains, so another team's claim on that zone lives on its preview base.
  for (const base of await foreignPreviewBases(teamId, exceptAppId))
    if (name === base || name.endsWith(`.${base}`))
      throw new Error(
        `${name} is under another team's preview domain on this Deplo. A hostname belongs to one team.`,
      );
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
    throw new Error(
      `${name} is this Deplo's own address, so an app can't be served there.`,
    );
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
  if (!row) throw new Error("App not found");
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
  if (taken)
    throw new Error(
      `${clean} is served by another team on this Deplo, so previews can't be published under it. A preview domain belongs to one team.`,
    );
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
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = wildcardDomain(label, randomWord(), ip);
    if (!(await domainNameExists(candidate))) return candidate;
  }
  return wildcardDomain(label, `${randomWord()}-${newId("").slice(1, 5)}`, ip);
}

/** Does any app here answer for this hostname? Unscoped on purpose: the caller is the public page a stopped app is served with. */
export async function hostnameIsServedHere(raw: string): Promise<boolean> {
  const host = normalizePreferredHost(raw).replace(/:\d+$/, "");
  if (!host) return false;
  if (isPanelHost(host)) return true;
  const claimed = await getDb()
    .select({ id: domainsTable.id })
    .from(domainsTable)
    .where(sql`lower(${domainsTable.name}) = ${host}`)
    .limit(1);
  if (claimed.length > 0) return true;
  // A preview host never enters `domains`: it is built straight into a router under the app's base.
  const bases = await getDb()
    .select({ base: appsTable.previewBaseDomain })
    .from(appsTable)
    .where(isNotNull(appsTable.previewBaseDomain));
  return bases.some(({ base }) => {
    const b = (base ?? "").trim().toLowerCase();
    return b !== "" && (host === b || host.endsWith(`.${b}`));
  });
}
