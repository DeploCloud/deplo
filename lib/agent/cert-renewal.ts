import "server-only";

import { X509Certificate } from "node:crypto";

import { eq, isNotNull } from "drizzle-orm";

import { getDb } from "../db/client";
import { servers as serversTable } from "../db/schema/control-plane/servers";
import { connectAgent } from "../infra/agent-client/connect";
import { currentLink, repinAgentLink } from "../infra/agent-link/registry";
import { dispatchServerAlert } from "../notify/dispatch";
import { localized } from "../notify/text";
import { signAgentCsr } from "./pki";
import {
  dropNextCert,
  promoteNextCert,
  stageNextCert,
} from "../data/servers/agent-identity";
import { instanceFrozen } from "../data/deplo-move/freeze";

export const CERT_RENEWAL_CAPABILITY = "cert-renewal";

const RENEWAL_WINDOW_MS = 30 * 24 * 3_600_000;
/** The key rotates this often over the link, so a copy that misses one is locked out (ADR-0050). */
export const KEY_ROTATION_MS = 30 * 24 * 3_600_000;

function leafDates(certPem: string): { from: Date; to: Date } | null {
  try {
    const x = new X509Certificate(certPem);
    const from = new Date(x.validFrom);
    const to = new Date(x.validTo);
    return isNaN(from.getTime()) || isNaN(to.getTime()) ? null : { from, to };
  } catch {
    return null;
  }
}

function leafNotAfter(certPem: string): Date | null {
  return leafDates(certPem)?.to ?? null;
}

/** Its dates are a schedule: due once its key is a rotation old, or its date is near or gone. */
export function rotationDue(certPem: string, now = Date.now()): boolean | null {
  const d = leafDates(certPem);
  if (!d) return null;
  return dateNear(d, now) || now - d.from.getTime() >= KEY_ROTATION_MS;
}

// Close to its date the certificate rotates whatever else is due.
const dateNear = (d: { to: Date }, now: number) =>
  d.to.getTime() - now <= RENEWAL_WINDOW_MS;

type Renewal = { renewed: boolean; reason: string };
const renewing = new Map<string, Promise<Renewal>>();

/** One rotation per server at a time: a second would replace the agent's pending key under the first. */
export function renewAgentCertIfDue(
  serverId: string,
  opts: { now?: boolean } = {},
): Promise<Renewal> {
  const running = renewing.get(serverId);
  if (running) return running;
  const run = renewNow(serverId, !!opts.now).finally(() =>
    renewing.delete(serverId),
  );
  renewing.set(serverId, run);
  return run;
}

export function rotationInFlight(serverId: string): boolean {
  return renewing.has(serverId);
}

const lockedOut = new Map<string, number>();

export function __resetCopyLockoutForTest(): void {
  lockedOut.clear();
}

/** A copy was caught: the server that kept its link gets a new key now, so the copy is refused for good (ADR-0050). */
export function rotateAfterCopy(serverId: string): void {
  if (Date.now() - (lockedOut.get(serverId) ?? 0) < 10 * 60_000) return;
  lockedOut.set(serverId, Date.now());
  void renewAgentCertIfDue(serverId, { now: true }).then(
    (r) => console.log(`[cert-renewal] ${serverId} after a copy: ${r.reason}`),
    (e) => console.warn(`[cert-renewal] ${serverId} after a copy: ${e}`),
  );
}

async function renewNow(serverId: string, now: boolean): Promise<Renewal> {
  const [row] = await getDb()
    .select({
      ip: serversTable.ip,
      host: serversTable.host,
      certPem: serversTable.agentCertPem,
      fingerprint: serversTable.agentCertFingerprint,
      staged: serversTable.agentNextCertFingerprint,
    })
    .from(serversTable)
    .where(eq(serversTable.id, serverId))
    .limit(1);
  if (!row?.certPem) return { renewed: false, reason: "no stored agent cert" };
  // The agent may already hold it: replacing it here would leave that key unknown at its next link.
  if (row.staged)
    return { renewed: false, reason: "waiting for its staged key to link" };
  const due = rotationDue(row.certPem);
  if (due === null)
    return { renewed: false, reason: "unparseable stored cert" };
  if (!due && !now) return { renewed: false, reason: "not due" };

  const conn = await connectAgent(serverId);
  try {
    const hello = await conn.hello();
    if (!hello.capabilities?.includes(CERT_RENEWAL_CAPABILITY))
      return {
        renewed: false,
        reason: "agent lacks the cert-renewal capability",
      };

    const { csrPem } = await conn.renewalCsr();
    const dialHosts = [row.ip, row.host].filter(Boolean) as string[];
    const signed = await signAgentCsr(csrPem, dialHosts);
    // Staged before the agent installs it: a rotation cut halfway leaves a key the door still takes.
    await stageNextCert(serverId, signed);
    const res = await conn.installRenewedCert({
      certPem: signed.certPem,
      caPem: "",
    });
    if (!res.ok) {
      await dropNextCert(serverId, signed.fingerprint);
      return { renewed: false, reason: `agent rejected install: ${res.error}` };
    }
    if (!(await promoteNextCert(serverId, signed.fingerprint)))
      return { renewed: false, reason: "its link promoted the new key first" };
    // The rotation ran over this machine's own link: it stays open, so no call on it is cut; the next link proves the new key.
    if (row.fingerprint)
      repinAgentLink(serverId, row.fingerprint, signed.fingerprint);
    return {
      renewed: true,
      reason: `renewed until ${notAfterOf(signed.certPem)}`,
    };
  } finally {
    conn.close();
  }
}

function notAfterOf(certPem: string): string {
  const d = leafNotAfter(certPem);
  return d ? d.toISOString() : "unknown";
}

export async function sweepExpiringAgentCerts(): Promise<void> {
  if (await instanceFrozen()) return;
  const rows = await getDb()
    .select({ id: serversTable.id, name: serversTable.name })
    .from(serversTable)
    .where(isNotNull(serversTable.agentCertPem));
  for (const s of rows) {
    // Off its link it cannot rotate, and the door rotates it as it links: nothing to alert.
    if (!currentLink(s.id)) continue;
    try {
      const r = await renewAgentCertIfDue(s.id);
      if (r.renewed || r.reason.startsWith("waiting for"))
        console.log(`[cert-renewal] ${s.name}: ${r.reason}`);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      console.warn(`[cert-renewal] ${s.name} (${s.id}): ${why}`);
      dispatchServerAlert(s.id, {
        key: "agent_certificate_failed",
        dedupe: { id: `certrenew:${s.id}`, state: "failed" },
        ...localized((t) => ({
          title: t("servers.keyNotRenewed.title", { name: s.name }),
          body: t("servers.keyNotRenewed.body", { reason: why }),
        })),
        path: "/settings/servers",
      });
    }
  }
}
