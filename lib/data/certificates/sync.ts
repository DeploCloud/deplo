import "server-only";

import { eq } from "drizzle-orm";

import { decryptSecretOrThrow } from "../../crypto";
import { getDb } from "../../db/client";
import { tlsCertificateKept } from "../../db/schema/control-plane/certificates";
import { clusterMembers } from "../../db/schema/control-plane/clusters";
import {
  servers as serversTable,
  serverTeams,
} from "../../db/schema/control-plane/servers";
import {
  traefikCertificates,
  withTraefikCertificates,
} from "../../deploy/traefik-stack";
import { nowIso } from "../../ids";
import {
  applyTraefikConfig,
  fetchHostInfo,
  withTraefikStackLock,
} from "../../infra/agent-client/host-ops";
import { onAgentLink, serverAnswers } from "../../infra/agent-link/registry";
import { messageOf } from "../../utils";
import { recordActivity } from "../activity";
import { instanceFrozen } from "../deplo-move/freeze";
import { getServerById, listAllServers } from "../servers/roster";
import type { CertificatePair } from "./pem";
import { saveFoundCertificates } from "./store";
import {
  covers,
  loadCertificates,
  loadServedDomains,
  type StoredCertificate,
} from "./uses";

// https://deplo.build/docs/advanced/custom-certificates

/** What a server's proxy needs: certificates covering a domain it serves (a cluster App's on every member). */
export async function desiredCertificates(
  serverId: string,
  alsoAppIds: string[] = [],
): Promise<StoredCertificate[]> {
  const [certs, domains, member, kept] = await Promise.all([
    loadCertificates(),
    loadServedDomains(),
    getDb()
      .select({ clusterId: clusterMembers.clusterId })
      .from(clusterMembers)
      .where(eq(clusterMembers.serverId, serverId))
      .limit(1),
    getDb()
      .select({ id: tlsCertificateKept.certificateId })
      .from(tlsCertificateKept)
      .where(eq(tlsCertificateKept.serverId, serverId)),
  ]);
  const keep = new Set(kept.map((k) => k.id));
  const clusterId = member[0]?.clusterId ?? null;
  const served = domains.filter(
    (d) =>
      d.serverId === serverId ||
      (clusterId !== null && d.clusterId === clusterId) ||
      alsoAppIds.includes(d.appId),
  );
  // What was there before the list existed may serve names Deplo does not route, like its own address.
  return certs.filter(
    (c) => keep.has(c.id) || served.some((d) => covers(c, d.name, d.teamId)),
  );
}

export type SyncOutcome = "applied" | "unchanged" | "skipped";

/** Puts exactly the needed certificates on the server's proxy; the first time, keeps what it found there. */
export async function syncServerCertificates(
  serverId: string,
  alsoAppIds: string[] = [],
): Promise<SyncOutcome> {
  if (await instanceFrozen()) return "skipped";
  const readServer = async () =>
    (
      await getDb()
        .select({
          name: serversTable.name,
          importOnly: serversTable.importOnly,
          allTeams: serversTable.allTeams,
          importedAt: serversTable.certificatesImportedAt,
        })
        .from(serversTable)
        .where(eq(serversTable.id, serverId))
        .limit(1)
    )[0];
  const before = await readServer();
  if (!before || before.importOnly) return "skipped";

  return withTraefikStackLock(serverId, async () => {
    // Read again under the lock: a first sync that just ran must not be taken for what was there before.
    const server = await readServer();
    if (!server) return "skipped";
    // Empty: Deplo did not install this server's proxy, so its certificates are not Deplo's to manage.
    const yaml = (await fetchHostInfo(serverId)).traefikComposeYaml;
    if (!yaml) return "skipped";
    const onHost = traefikCertificates(yaml);
    if (!server.importedAt) {
      // Shared like the server it was found on, unless another team already serves a name under it.
      const teamIds = server.allTeams
        ? []
        : (
            await getDb()
              .select({ teamId: serverTeams.teamId })
              .from(serverTeams)
              .where(eq(serverTeams.serverId, serverId))
          ).map((r) => r.teamId);
      const found = await saveFoundCertificates(
        onHost,
        { allTeams: server.allTeams, teamIds },
        "widen",
      );
      if (found.length > 0)
        await getDb()
          .insert(tlsCertificateKept)
          .values(found.map((certificateId) => ({ certificateId, serverId })))
          .onConflictDoNothing();
      await getDb()
        .update(serversTable)
        .set({ certificatesImportedAt: nowIso() })
        .where(eq(serversTable.id, serverId));
    }
    const wanted: CertificatePair[] = (
      await desiredCertificates(serverId, alsoAppIds)
    ).map((c) => ({
      certPem: c.certPem,
      keyPem: decryptSecretOrThrow(
        c.keyPemEnc,
        "a TLS certificate's private key",
      ),
    }));
    if (samePairs(onHost, wanted)) return "unchanged";
    const next = withTraefikCertificates(yaml, wanted);
    if (next === yaml) return "unchanged";
    const res = await applyTraefikConfig(serverId, { composeYaml: next });
    if (!res.ok)
      throw new Error(
        withComposeHint(
          res.error || `Could not install the certificates on ${server.name}`,
        ),
      );
    return "applied";
  });
}

const key = (p: CertificatePair) => `${p.certPem.trim()}\n${p.keyPem.trim()}`;

function samePairs(a: CertificatePair[], b: CertificatePair[]): boolean {
  const x = a.map(key).sort();
  const y = b.map(key).sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

function withComposeHint(error: string): string {
  return /config/i.test(error)
    ? `${error} Installing a certificate needs Docker Compose 2.23.1 or newer on that server.`
    : error;
}

const SYNC = Symbol.for("deplo.certificates.sync");
type SyncState = {
  running: Promise<void> | null;
  again: boolean;
  reported: Set<string>;
  off: (() => void) | null;
  checkedAt: number;
};
const g = globalThis as unknown as { [SYNC]?: SyncState };
const state = (): SyncState =>
  (g[SYNC] ??= {
    running: null,
    again: false,
    reported: new Set(),
    off: null,
    checkedAt: Date.now(),
  });

const EXPIRY_CHECK_MS = 15 * 60 * 1000;

/** True when a certificate ran out since the last look: it comes off every proxy now, not at the next sweep. */
export async function certificateExpiredSince(since: number): Promise<boolean> {
  const now = Date.now();
  return (await loadCertificates()).some((c) => {
    const end = c.info ? Date.parse(c.info.notAfter) : NaN;
    return end > since && end <= now;
  });
}

/** Every server once, one after another; a server that does not answer is left to its next link. */
export async function syncCertificatesEverywhere(): Promise<void> {
  if (await instanceFrozen()) return;
  for (const s of await listAllServers()) {
    if (s.importOnly || serverAnswers(s.id) === false) continue;
    await syncReporting(s.id, s.name);
  }
}

async function syncReporting(serverId: string, name: string): Promise<void> {
  try {
    await syncServerCertificates(serverId);
    state().reported.delete(serverId);
  } catch (e) {
    const message = `Could not install TLS certificates on ${name}: ${messageOf(e)}. Deplo tries again when the server reconnects.`;
    // Once per process and server: the sweep retries, and the trail needs it once.
    if (state().reported.has(serverId)) return;
    state().reported.add(serverId);
    await recordActivity("server", message, "Deplo");
  }
}

/** After a certificate or its teams change: runs in the background, coalescing calls made while one runs. */
export function syncCertificatesSoon(): Promise<void> {
  const s = state();
  if (s.running) {
    s.again = true;
    return s.running;
  }
  s.running = (async () => {
    do {
      s.again = false;
      await syncCertificatesEverywhere().catch((e) =>
        console.warn(`[certificates] sync failed: ${messageOf(e)}`),
      );
    } while (s.again);
  })().finally(() => {
    s.running = null;
  });
  return s.running;
}

/** Before an App's routes apply: its servers, and every member of its cluster, get what its domains need. */
export async function ensureAppCertificates(
  appId: string,
  serverIds: string[],
): Promise<void> {
  try {
    const certs = await loadCertificates();
    if (certs.length === 0) return;
    const domains = (await loadServedDomains(appId)).filter((d) =>
      certs.some((c) => covers(c, d.name, d.teamId)),
    );
    if (domains.length === 0) return;
    // Any member can take a cluster App over, with Deplo down: none of them may wait for the sweep.
    const clusterId = domains.find((d) => d.clusterId)?.clusterId;
    const members = clusterId
      ? (
          await getDb()
            .select({ serverId: clusterMembers.serverId })
            .from(clusterMembers)
            .where(eq(clusterMembers.clusterId, clusterId))
        ).map((m) => m.serverId)
      : [];
    for (const serverId of new Set([...serverIds, ...members]))
      await syncServerCertificates(serverId, [appId]).catch((e) =>
        console.warn(`[certificates] ${appId} on ${serverId}: ${messageOf(e)}`),
      );
  } catch (e) {
    console.warn(`[certificates] ${appId}: ${messageOf(e)}`);
  }
}

/** Each server gets its certificates when it links, which is also when the ones already there are read in. */
export function startCertificateSync(): void {
  const s = state();
  if (s.off) return;
  const timer = setInterval(() => {
    const since = s.checkedAt;
    s.checkedAt = Date.now();
    void certificateExpiredSince(since)
      .then((expired) => {
        if (expired) void syncCertificatesSoon();
      })
      .catch((err) => console.warn(`[certificates] ${messageOf(err)}`));
  }, EXPIRY_CHECK_MS);
  timer.unref?.();
  const unlink = onAgentLink((e) => {
    if (e.type !== "up") return;
    void getServerById(e.serverId)
      .then((server) => server && syncReporting(server.id, server.name))
      .catch((err) =>
        console.warn(`[certificates] ${e.serverId}: ${messageOf(err)}`),
      );
  });
  s.off = () => {
    clearInterval(timer);
    unlink();
  };
}
