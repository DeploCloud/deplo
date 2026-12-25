import "server-only";

import type { Alert } from "../../notify/dispatch";
import { instanceAdminTeamIds } from "../../notify/server-teams";
import { localized } from "../../notify/text";
import { loadCertificates } from "./uses";

export const CERT_WARN_DAYS = 21;

/** The certificates to warn about, and who hears it: only an instance admin can renew one. */
export async function certificateExpiryAlerts(): Promise<{
  teamIds: string[];
  alerts: Omit<Alert, "teamId">[];
}> {
  const due = (await loadCertificates()).filter(
    (c) => c.info && (c.info.expired || c.info.expiresInDays <= CERT_WARN_DAYS),
  );
  if (due.length === 0) return { teamIds: [], alerts: [] };
  return {
    // The teams an instance admin owns, not every team the certificate serves.
    teamIds: await instanceAdminTeamIds(),
    alerts: due.map((c) => {
      const { subject, expired, expiresInDays } = c.info!;
      return {
        key: "certificate_expiring",
        dedupe: { id: `cert:${c.id}`, state: expired ? "expired" : "expiring" },
        ...localized((t) => ({
          title: expired
            ? t("domains.certificate.expired", { subject })
            : t("domains.certificate.expiring", {
                subject,
                days: expiresInDays,
              }),
          body: t("domains.certificate.body"),
        })),
        path: "/settings/certificates",
      };
    }),
  };
}
