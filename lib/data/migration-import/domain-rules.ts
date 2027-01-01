import "server-only";

import { isInstanceAdmin, requireActiveTeamId } from "../../membership";
import type { MappedDomain } from "../../migration/map/domains";
import type { SourceDomain } from "../../migration/model";
import { blocker, type Note } from "../../migration/note";
import { wwwCounterpart } from "../../domains/www-redirect";
import { loadDomainsForApp } from "../app-graph-load";
import { updateDomain } from "../domains/crud";
import { parseCertificate } from "../certificates/pem";
import { saveFoundCertificates } from "../certificates/store";
import { covers, loadCertificates } from "../certificates/uses";
import {
  reason,
  reportText,
  type ReportKey,
} from "../../migration/report-text";

// A middleware lives on the proxy, not on the domain: one missing here leaves the domain answering nothing.
export async function noteDomainMiddlewares(
  appId: string,
  notes: Note[],
): Promise<void> {
  for (const d of await loadDomainsForApp(appId))
    if (d.middlewares?.length)
      notes.push(
        blocker(
          reportText("domains.middlewares", {
            host: d.name,
            names: d.middlewares.join(", "),
          }),
        ),
      );
}

// A domain moved onto a temporary address keeps its route only; what it set beyond that is named.
export function noteLeftRules(
  from: MappedDomain,
  to: string,
  notes: Note[],
): void {
  const r = from.rules;
  if (!r) return;
  const off = r.securityHeaders === false;
  if (r.corsOrigins?.length || off || r.proxied || r.middlewares?.length)
    notes.push(
      reportText("domains.rulesLeft", {
        host: from.host,
        address: to,
        origins: r.corsOrigins?.join(", ") || "none",
        headers: off ? "off" : "on",
        proxied: r.proxied ? "on" : "off",
        middlewares: r.middlewares?.join(", ") || "none",
      }),
    );
}

const WITHHELD: Record<string, ReportKey> = {
  admin: "certificate.adminToken",
  missing: "certificate.gone",
  unreadable: "certificate.unreadable",
  old: "certificate.tooOld",
};
const withheldWhy = (why: string) => reportText(WITHHELD[why] ?? "reason.none");

// Before the domains land: one with a certificate shared with this team stays "custom", any other lands without one.
export async function landDomainCertificates(
  domains: MappedDomain[],
  notes: Note[],
): Promise<void> {
  const wanted = domains.filter((d) => !d.generated && d.rules?.certificate);
  if (wanted.length === 0) return;
  const teamId = await requireActiveTeamId();
  const admin = await isInstanceAdmin();
  let certs = admin ? await loadCertificates() : [];
  for (const d of wanted) {
    const cert = d.rules!.certificate!;
    if (certs.some((c) => covers(c, d.host, teamId))) {
      d.certProvider = "custom";
      d.entrypoint = "websecure";
      if ("withheld" in cert)
        notes.push(
          reportText("certificate.kept", {
            host: d.host,
            error: withheldWhy(cert.withheld),
          }),
        );
      continue;
    }
    let why: string;
    if ("withheld" in cert) why = withheldWhy(cert.withheld);
    else if (!admin) why = reportText("certificate.adminHere");
    else
      try {
        await saveFoundCertificates([parseCertificate(cert)], {
          allTeams: false,
          teamIds: [teamId],
        });
        certs = await loadCertificates();
        if (certs.some((c) => covers(c, d.host, teamId))) {
          d.certProvider = "custom";
          d.entrypoint = "websecure";
          notes.push(reportText("certificate.saved", { host: d.host }));
          continue;
        }
        why = reportText("certificate.notShared");
      } catch (e) {
        why = reason(e);
      }
    notes.push(
      blocker(reportText("certificate.lost", { host: d.host, error: why })),
    );
  }
}

// Another Deplo only ever redirects a host to its www twin, so that is the redirect made here.
export async function landDomainRedirects(
  appId: string,
  source: SourceDomain[] | null | undefined,
  notes: Note[],
): Promise<void> {
  for (const d of source ?? []) {
    const host = d.host.trim().toLowerCase();
    const to = d.nativeRules?.redirectTo?.trim().toLowerCase();
    if (!to) continue;
    const target = (await loadDomainsForApp(appId)).find(
      (r) => r.name === to && !r.redirectTo,
    );
    const why = !target
      ? reportText("redirect.targetMissing", { host: to })
      : wwwCounterpart(to) !== host
        ? reportText("redirect.onlyWww")
        : null;
    try {
      if (why) throw new Error(why);
      await updateDomain(target!.id, { www: "toThis" });
    } catch (e) {
      notes.push(
        reportText("redirect.lost", {
          host,
          address: to,
          error: reason(e),
        }),
      );
    }
  }
}
