import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { domains as domainsTable } from "../../db/schema/control-plane/domains";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import {
  tlsCertificates,
  tlsCertificateTeams,
} from "../../db/schema/control-plane/certificates";
import { wildcardEmbeddedIp } from "../../deploy/domains";
import {
  certificateCovers,
  tryDescribeCertificate,
  type CertificateInfo,
} from "./pem";

export type StoredCertificate = {
  id: string;
  certPem: string;
  keyPemEnc: string;
  allTeams: boolean;
  teamIds: string[];
  // Null when the PEM no longer parses: listed so an admin can delete it, never installed.
  info: CertificateInfo | null;
};

export type ServedDomain = {
  name: string;
  appId: string;
  appName: string;
  teamId: string;
  teamName: string;
  serverId: string;
  clusterId: string | null;
  // Set to its own certificate; any other HTTPS domain is served with one that covers it too.
  custom: boolean;
};

export const grantedTo = (c: StoredCertificate, teamId: string): boolean =>
  c.allTeams || c.teamIds.includes(teamId);

/** Valid, granted to the team, and naming the host. */
export const covers = (
  c: StoredCertificate,
  host: string,
  teamId: string,
): boolean =>
  !!c.info &&
  !c.info.expired &&
  grantedTo(c, teamId) &&
  certificateCovers(c.info.domains, host);

export async function loadCertificates(): Promise<StoredCertificate[]> {
  const db = getDb();
  const [rows, grants] = await Promise.all([
    db.select().from(tlsCertificates).orderBy(tlsCertificates.createdAt),
    db.select().from(tlsCertificateTeams),
  ]);
  return rows.map((r) => ({
    id: r.id,
    certPem: r.certPem,
    keyPemEnc: r.keyPemEnc,
    allTeams: r.allTeams,
    teamIds: grants
      .filter((g) => g.certificateId === r.id)
      .map((g) => g.teamId),
    info: tryDescribeCertificate(r.certPem),
  }));
}

/** Every domain the proxy serves over HTTPS: a proxy holding a certificate for a name never orders another. */
export async function loadServedDomains(): Promise<ServedDomain[]> {
  const rows = await getDb()
    .select({
      name: domainsTable.name,
      appId: appsTable.id,
      appName: appsTable.name,
      teamId: appsTable.teamId,
      teamName: teamsTable.name,
      serverId: appsTable.serverId,
      clusterId: appsTable.clusterId,
      certProvider: domainsTable.certProvider,
      tunnel: domainsTable.tunnel,
    })
    .from(domainsTable)
    .innerJoin(appsTable, eq(appsTable.id, domainsTable.appId))
    .innerJoin(teamsTable, eq(teamsTable.id, appsTable.teamId));
  // A temporary address never serves one (`temporaryAddressTls`), and a tunnel's HTTPS is Cloudflare's.
  return rows
    .filter(
      (r) =>
        r.certProvider !== "none" &&
        !r.tunnel &&
        wildcardEmbeddedIp(r.name) == null,
    )
    .map((r) => ({
      name: r.name,
      appId: r.appId,
      appName: r.appName,
      teamId: r.teamId,
      teamName: r.teamName,
      serverId: r.serverId,
      clusterId: r.clusterId,
      custom: r.certProvider === "custom",
    }));
}

export async function loadCustomDomains(): Promise<ServedDomain[]> {
  return (await loadServedDomains()).filter((d) => d.custom);
}

/** The domains a certificate serves today: the ones it is the only reason for, and the ones it shares. */
export function domainsUsing(
  cert: StoredCertificate,
  domains: ServedDomain[],
): ServedDomain[] {
  return domains.filter((d) => covers(cert, d.name, d.teamId));
}

/** Domains that have a certificate now and would have none once `next` replaces `current`. */
export function domainsLosingCover(
  current: StoredCertificate[],
  next: StoredCertificate[],
  domains: ServedDomain[],
): ServedDomain[] {
  return domains.filter(
    (d) =>
      current.some((c) => covers(c, d.name, d.teamId)) &&
      !next.some((c) => covers(c, d.name, d.teamId)),
  );
}

export function inUseError(lost: ServedDomain[], action: string): Error {
  const names = [
    ...new Set(lost.map((d) => `${d.name} (${d.teamName})`)),
  ].slice(0, 10);
  const more =
    lost.length > names.length ? ` and ${lost.length - names.length} more` : "";
  return new Error(
    `${action}: these domains still use it: ${names.join(", ")}${more}. Switch them to another certificate first.`,
  );
}
