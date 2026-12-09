import "server-only";

import { eq, inArray } from "drizzle-orm";

import { getCurrentUser } from "../../auth/current-user";
import { encryptSecret } from "../../crypto";
import { getDb } from "../../db/client";
import {
  tlsCertificateKept,
  tlsCertificates,
  tlsCertificateTeams,
} from "../../db/schema/control-plane/certificates";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { servers as serversTable } from "../../db/schema/control-plane/servers";
import { newId, nowIso } from "../../ids";
import { userError } from "../../i18n/user-error";
import { requireActiveTeamId, requireInstanceAdmin } from "../../membership";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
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
  foreignDomainsUnder,
  foreignError,
  inUseError,
  loadCertificates,
  loadCustomDomains,
  loadServedDomains,
  type ServedDomain,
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
  // Servers whose proxy held it before the list existed: it stays there, serving whatever it served.
  keptOn: string[];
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
  const [domains, kept] = await Promise.all([
    loadCustomDomains(),
    getDb()
      .select({
        certificateId: tlsCertificateKept.certificateId,
        name: serversTable.name,
      })
      .from(tlsCertificateKept)
      .innerJoin(
        serversTable,
        eq(serversTable.id, tlsCertificateKept.serverId),
      ),
  ]);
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
    keptOn: kept.filter((k) => k.certificateId === c.id).map((k) => k.name),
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
  const same = current.find((c) => c.info?.fingerprint === info.fingerprint);
  if (same) {
    // The same certificate again, usually with its chain fixed: the new text replaces the old.
    if (same.certPem.trim() !== pair.certPem.trim()) {
      await getDb()
        .update(tlsCertificates)
        .set({ certPem: pair.certPem, keyPemEnc: encryptSecret(pair.keyPem) })
        .where(eq(tlsCertificates.id, same.id));
      await recordActivity(
        "instance",
        activityText("certificates.chainUpdated", {
          domains: info.domains.join(", "),
        }),
        user.name,
        null,
        teamId,
      );
    }
    return describeAll(await loadCertificates());
  }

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
  const served = await loadServedDomains();
  const lost = domainsLosingCover(current, next, onlyCustom(served));
  if (lost.length > 0) throw inUseError(lost, "add");
  const foreign = foreignDomainsUnder(added, served);
  if (foreign.length > 0) throw foreignError(foreign);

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
    if (replaced.length > 0) {
      const ids = replaced.map((c) => c.id);
      // A renewal stays on every server the certificate it replaces was found on.
      const kept = await tx
        .selectDistinct({ serverId: tlsCertificateKept.serverId })
        .from(tlsCertificateKept)
        .where(inArray(tlsCertificateKept.certificateId, ids));
      if (kept.length > 0)
        await tx
          .insert(tlsCertificateKept)
          .values(
            kept.map((k) => ({ certificateId: id, serverId: k.serverId })),
          );
      await tx.delete(tlsCertificates).where(inArray(tlsCertificates.id, ids));
    }
  });

  await recordActivity(
    "instance",
    activityText(
      replaced.length > 0 ? "certificates.replaced" : "certificates.added",
      { domains: info.domains.join(", ") },
    ),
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
  if (!target) throw userError("domains.certificates.notListed");
  const next = current.filter((c) => c !== target);
  const lost = domainsLosingCover(current, next, await loadCustomDomains());
  if (lost.length > 0) throw inUseError(lost, "delete");

  await getDb().delete(tlsCertificates).where(eq(tlsCertificates.id, id));
  await recordActivity(
    "instance",
    activityText("certificates.deleted", { domains: nameOf(target) }),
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
  if (!target) throw userError("domains.certificates.notListed");
  const updated = { ...target, ...grants };
  const next = current.map((c) => (c === target ? updated : c));
  const served = await loadServedDomains();
  const lost = domainsLosingCover(current, next, onlyCustom(served));
  if (lost.length > 0) throw inUseError(lost, "share");
  const foreign = foreignDomainsUnder(updated, served);
  if (foreign.length > 0) throw foreignError(foreign);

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
      ? activityText("certificates.sharedAll", { domains: nameOf(target) })
      : activityText("certificates.sharedTeams", {
          domains: nameOf(target),
          count: grants.teamIds.length,
        }),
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
  // "widen" shares it with every team rather than refuse: a proxy's own pairs are read in whatever they cover.
  onForeign: "refuse" | "widen" = "refuse",
): Promise<string[]> {
  const known = new Map(
    (await loadCertificates()).map((c) => [c.info?.fingerprint, c.id]),
  );
  const served = access.allTeams ? [] : await loadServedDomains();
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
    let grants = access;
    const probe = { id: "", certPem: "", keyPemEnc: "", ...access, info };
    const foreign = foreignDomainsUnder(probe, served);
    if (foreign.length > 0) {
      if (onForeign === "refuse") throw foreignError(foreign);
      grants = { allTeams: true, teamIds: [] };
    }
    // Two proxies holding the same pair can be read at once: the second finds the first's row.
    const id = await getDb().transaction(async (tx) => {
      const [row] = await tx
        .insert(tlsCertificates)
        .values({
          id: newId("tlscert"),
          sha256: info.fingerprint,
          certPem: pair.certPem,
          keyPemEnc: encryptSecret(pair.keyPem),
          allTeams: grants.allTeams,
          createdAt: nowIso(),
          createdBy: null,
        })
        .onConflictDoNothing({ target: tlsCertificates.sha256 })
        .returning({ id: tlsCertificates.id });
      if (!row) {
        const [held] = await tx
          .select({ id: tlsCertificates.id })
          .from(tlsCertificates)
          .where(eq(tlsCertificates.sha256, info.fingerprint));
        return held.id;
      }
      if (!grants.allTeams && grants.teamIds.length > 0)
        await tx
          .insert(tlsCertificateTeams)
          .values(
            grants.teamIds.map((t) => ({ certificateId: row.id, teamId: t })),
          );
      return row.id;
    });
    known.set(info.fingerprint, id);
    ids.push(id);
  }
  return ids;
}

const onlyCustom = (domains: ServedDomain[]) => domains.filter((d) => d.custom);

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
      throw userError("domains.certificates.teamsGone");
  }
  return { allTeams: false, teamIds };
}
