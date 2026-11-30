import "server-only";

import { eq, inArray } from "drizzle-orm";

import { getCurrentUser } from "../../auth/current-user";
import { encryptSecret } from "../../crypto";
import { getDb } from "../../db/client";
import {
  tlsCertificates,
  tlsCertificateTeams,
} from "../../db/schema/control-plane/certificates";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { newId, nowIso } from "../../ids";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { recordActivity } from "../activity";
import {
  describeCertificate,
  parseCertificate,
  supersedes,
  type CertificateInfo,
  type CertificatePair,
} from "./pem";
import {
  domainsLosingCover,
  domainsUsing,
  inUseError,
  loadCertificates,
  loadCustomDomains,
  type StoredCertificate,
} from "./uses";

export type CertificateAccess = { allTeams: boolean; teamIds: string[] };

export type CertificateUse = {
  domain: string;
  appId: string;
  appName: string;
  teamName: string;
};

export type Certificate = Omit<CertificateInfo, "fingerprint"> & {
  id: string;
  fingerprint: string;
  allTeams: boolean;
  teamIds: string[];
  usedBy: CertificateUse[];
};

const UNREADABLE: Omit<CertificateInfo, "fingerprint"> = {
  subject: "Unreadable certificate",
  domains: [],
  issuer: "Unknown issuer",
  notBefore: new Date(0).toISOString(),
  notAfter: new Date(0).toISOString(),
  expired: true,
  expiresInDays: 0,
};

export async function listCertificates(): Promise<Certificate[]> {
  await requireInstanceAdmin();
  return describeAll(await loadCertificates());
}

async function describeAll(certs: StoredCertificate[]): Promise<Certificate[]> {
  const domains = await loadCustomDomains();
  return certs.map((c) => ({
    ...(c.info ?? UNREADABLE),
    id: c.id,
    fingerprint: c.info?.fingerprint ?? "",
    allTeams: c.allTeams,
    teamIds: c.teamIds,
    usedBy: domainsUsing(c, domains).map((d) => ({
      domain: d.name,
      appId: d.appId,
      appName: d.appName,
      teamName: d.teamName,
    })),
  }));
}

/** Adds a pair; one it covers every name of is replaced, and its teams carry over unless `access` says otherwise. */
export async function addCertificate(
  input: CertificatePair,
  access?: CertificateAccess,
): Promise<Certificate[]> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const user = (await getCurrentUser())!;

  const pair = parseCertificate(input);
  const info = describeCertificate(pair.certPem);
  const current = await loadCertificates();
  if (current.some((c) => c.info?.fingerprint === info.fingerprint))
    return describeAll(current);

  const names = new Set(info.domains);
  const replaced = current.filter(
    (c) => c.info && supersedes(names, c.info.domains),
  );
  const grants = access ? await checkedAccess(access) : inherited(replaced);
  const id = newId("tlscert");
  const added: StoredCertificate = {
    id,
    certPem: pair.certPem,
    keyPemEnc: encryptSecret(pair.keyPem),
    ...grants,
    info,
  };
  const next = [...current.filter((c) => !replaced.includes(c)), added];
  const lost = domainsLosingCover(current, next, await loadCustomDomains());
  if (lost.length > 0)
    throw inUseError(lost, "That certificate would leave domains without one");

  await getDb().transaction(async (tx) => {
    await tx.insert(tlsCertificates).values({
      id,
      sha256: info.fingerprint,
      certPem: added.certPem,
      keyPemEnc: added.keyPemEnc,
      allTeams: grants.allTeams,
      createdAt: nowIso(),
      createdBy: user.id,
    });
    if (grants.teamIds.length > 0)
      await tx
        .insert(tlsCertificateTeams)
        .values(grants.teamIds.map((t) => ({ certificateId: id, teamId: t })));
    if (replaced.length > 0)
      await tx.delete(tlsCertificates).where(
        inArray(
          tlsCertificates.id,
          replaced.map((c) => c.id),
        ),
      );
  });

  await recordActivity(
    "instance",
    `${replaced.length > 0 ? "Replaced" : "Added"} the TLS certificate for ${info.domains.join(", ")}`,
    user.name,
    null,
    teamId,
  );
  return describeAll(next);
}

export async function removeCertificate(id: string): Promise<Certificate[]> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const user = (await getCurrentUser())!;

  const current = await loadCertificates();
  const target = current.find((c) => c.id === id);
  if (!target) throw new Error("That certificate is not in the list");
  const next = current.filter((c) => c !== target);
  const lost = domainsLosingCover(current, next, await loadCustomDomains());
  if (lost.length > 0)
    throw inUseError(lost, "That certificate cannot be deleted");

  await getDb().delete(tlsCertificates).where(eq(tlsCertificates.id, id));
  await recordActivity(
    "instance",
    `Deleted the TLS certificate for ${nameOf(target)}`,
    user.name,
    null,
    teamId,
  );
  return describeAll(next);
}

export async function setCertificateTeams(
  id: string,
  access: CertificateAccess,
): Promise<Certificate[]> {
  await requireInstanceAdmin();
  const teamId = await requireActiveTeamId();
  const user = (await getCurrentUser())!;

  const grants = await checkedAccess(access);
  const current = await loadCertificates();
  const target = current.find((c) => c.id === id);
  if (!target) throw new Error("That certificate is not in the list");
  const next = current.map((c) => (c === target ? { ...c, ...grants } : c));
  const lost = domainsLosingCover(current, next, await loadCustomDomains());
  if (lost.length > 0) throw inUseError(lost, "Those teams cannot lose it yet");

  await getDb().transaction(async (tx) => {
    await tx
      .update(tlsCertificates)
      .set({ allTeams: grants.allTeams })
      .where(eq(tlsCertificates.id, id));
    await tx
      .delete(tlsCertificateTeams)
      .where(eq(tlsCertificateTeams.certificateId, id));
    if (grants.teamIds.length > 0)
      await tx
        .insert(tlsCertificateTeams)
        .values(grants.teamIds.map((t) => ({ certificateId: id, teamId: t })));
  });

  await recordActivity(
    "instance",
    grants.allTeams
      ? `Shared the TLS certificate for ${nameOf(target)} with all teams`
      : `Shared the TLS certificate for ${nameOf(target)} with ${grants.teamIds.length} team${grants.teamIds.length === 1 ? "" : "s"}`,
    user.name,
    null,
    teamId,
  );
  return describeAll(next);
}

/** Pairs Deplo found on a proxy or brought from another Deplo: saved once. Returns every pair's row id. */
export async function saveFoundCertificates(
  pairs: CertificatePair[],
  access: CertificateAccess = { allTeams: true, teamIds: [] },
): Promise<string[]> {
  const known = new Map(
    (await loadCertificates()).map((c) => [c.info?.fingerprint, c.id]),
  );
  const ids: string[] = [];
  for (const pair of pairs) {
    let info: CertificateInfo;
    try {
      info = describeCertificate(pair.certPem);
    } catch {
      continue;
    }
    const listed = known.get(info.fingerprint);
    if (listed) {
      ids.push(listed);
      continue;
    }
    const id = newId("tlscert");
    known.set(info.fingerprint, id);
    await getDb().transaction(async (tx) => {
      await tx.insert(tlsCertificates).values({
        id,
        sha256: info.fingerprint,
        certPem: pair.certPem,
        keyPemEnc: encryptSecret(pair.keyPem),
        allTeams: access.allTeams,
        createdAt: nowIso(),
        createdBy: null,
      });
      if (!access.allTeams && access.teamIds.length > 0)
        await tx
          .insert(tlsCertificateTeams)
          .values(
            access.teamIds.map((t) => ({ certificateId: id, teamId: t })),
          );
    });
    ids.push(id);
  }
  return ids;
}

const nameOf = (c: StoredCertificate) =>
  c.info?.domains.join(", ") || "an unreadable certificate";

function inherited(replaced: StoredCertificate[]): CertificateAccess {
  if (replaced.length === 0 || replaced.some((c) => c.allTeams))
    return { allTeams: true, teamIds: [] };
  return {
    allTeams: false,
    teamIds: [...new Set(replaced.flatMap((c) => c.teamIds))],
  };
}

async function checkedAccess(
  access: CertificateAccess,
): Promise<CertificateAccess> {
  if (access.allTeams) return { allTeams: true, teamIds: [] };
  const teamIds = [...new Set(access.teamIds)];
  if (teamIds.length > 0) {
    const known = await getDb()
      .select({ id: teamsTable.id })
      .from(teamsTable)
      .where(inArray(teamsTable.id, teamIds));
    if (known.length !== teamIds.length)
      throw new Error("One or more selected teams no longer exist.");
  }
  return { allTeams: false, teamIds };
}
