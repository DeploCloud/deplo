import "server-only";

import { requireActiveTeamId } from "../../membership";
import { certificateCovers } from "./pem";
import { covers, grantedTo, loadCertificates } from "./uses";

export type HostnameCertificate = {
  subject: string;
  domains: string[];
  notAfter: string;
  expiresInDays: number;
};

/** The certificate the active team's domain would be served with: names and dates only, never the pair. */
export async function certificateForHostname(
  name: string,
): Promise<HostnameCertificate | null> {
  const teamId = await requireActiveTeamId();
  const host = name.trim().toLowerCase();
  if (!host) return null;
  const found = (await loadCertificates())
    .filter((c) => covers(c, host, teamId))
    .sort((a, b) => b.info!.notAfter.localeCompare(a.info!.notAfter))[0];
  if (!found?.info) return null;
  const { subject, domains, notAfter, expiresInDays } = found.info;
  return { subject, domains, notAfter, expiresInDays };
}

/** A proxy picks a certificate by name alone, so a name under another team's certificate would be served with it. */
export async function assertCertificateGranted(
  name: string,
  teamId: string,
): Promise<void> {
  const host = name.trim().toLowerCase();
  const naming = (await loadCertificates()).filter(
    (c) => c.info && !c.info.expired && certificateCovers(c.info.domains, host),
  );
  if (naming.length === 0 || naming.some((c) => grantedTo(c, teamId))) return;
  throw new Error(
    `A certificate for ${naming[0].info!.subject} belongs to other teams. Ask an instance admin to share it with this team.`,
  );
}
