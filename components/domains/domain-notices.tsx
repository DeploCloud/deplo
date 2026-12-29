import { useTranslations } from "next-intl";
import { isRoutableDomain } from "@/lib/deploy/cloudflare";
import type { DomainDnsHints } from "@/lib/data/domains/dns-check";
import type { Domain } from "@/lib/types/domain";
import Link from "@/components/ui/link";
import { Button } from "@/components/ui/button";
import { DomainDnsAutoCheck } from "./domain-dns-auto-check";

import { ImportedDomainsNotice } from "./imported-domains-notice";

export function DomainNotices({
  appId,
  domains,
  serverIp,
  hints,
  domainsHref,
}: {
  appId: string;
  domains: Domain[];
  serverIp?: string | null;
  hints: Promise<DomainDnsHints>;
  domainsHref?: string;
}) {
  const t = useTranslations("domains.notices");
  const unsettled = domains.filter((domain) => !isRoutableDomain(domain));
  const imported = domains
    .filter((domain) => domain.importedFrom?.trim())
    .map(({ id, name, importedFrom }) => ({
      id,
      name,
      importedFrom: importedFrom!,
    }));
  const action = domainsHref ? (
    <Button asChild size="sm" variant="default">
      <Link href={domainsHref}>{t("viewDomains")}</Link>
    </Button>
  ) : undefined;
  return (
    <>
      <ImportedDomainsNotice appId={appId} domains={imported} action={action} />
      {unsettled.length > 0 && (
        <DomainDnsAutoCheck
          domains={unsettled}
          serverIp={serverIp}
          hints={hints}
          action={action}
        />
      )}
    </>
  );
}
