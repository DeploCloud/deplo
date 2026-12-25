import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getAppBySlug } from "@/lib/data/apps/listing";
import { serverIpForApp } from "@/lib/data/servers/roster";
import { listDomains } from "@/lib/data/domains/crud";
import { domainDnsHints } from "@/lib/data/domains/dns-check";
import { autoDnsZones } from "@/lib/data/dns-providers/provision";
import { productionDomain } from "@/lib/deploy/domains";
import { generatedDomainZone } from "@/lib/data/instance-settings/generated-zone";
import { composeServiceNames } from "@/lib/deploy/compose-stack/compose-read";
import { redactComposeForDisplay } from "@/lib/deploy/compose-redact";
import { usesComposeStack } from "@/lib/utils";
import { EmptyState } from "@/components/shared/empty-state";

import { AddDomain } from "@/components/domains/add-domain";
import { DomainNotices } from "@/components/domains/domain-notices";
import { DomainTable, DomainsIntro } from "@/components/domains/domain-table";
import {
  PendingCreateProvider,
  PendingList,
  PendingRows,
} from "@/components/shared/pending-create";
import { AppNoDomainsArt } from "@/components/art/apps";

export async function generateMetadata() {
  const t = await getTranslations("domains.page");
  return { title: t("metaTitle") };
}

export default async function AppDomainsPage(
  props: PageProps<"/[team]/apps/[slug]/domains">,
) {
  const { slug } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();
  const t = await getTranslations("domains.page");
  const [[domains, hints], serverIp, zones, zone] = await Promise.all([
    listDomains(project.id).then(
      async (list) => [list, await domainDnsHints(project.id, list)] as const,
    ),
    serverIpForApp(project.id),
    autoDnsZones(),
    generatedDomainZone(),
  ]);
  const autoDns = zones.map((z) => z.zoneName);
  const suggestedDomain = serverIp
    ? productionDomain(project.slug, serverIp, zone)
    : undefined;
  const isComposeStack = usesComposeStack(project);
  const containerCount = isComposeStack
    ? composeServiceNames(project.compose).length
    : 1;
  const showContainer =
    containerCount > 1 ||
    (isComposeStack && domains.some((d) => !(d.service ?? "").trim()));

  const composeForBrowser =
    project.compose == null ? null : redactComposeForDisplay(project.compose);
  return (
    <PendingCreateProvider count={domains.length}>
      <div className="space-y-4">
        <DomainsIntro
          note={
            !serverIp && (
              <p className="mt-1 text-sm text-muted-foreground">
                {t("noGeneratedAddress")}
              </p>
            )
          }
          action={
            <AddDomain
              project={{
                id: project.id,
                name: project.name,
                compose: composeForBrowser,
                defaultPort: project.build.port,
              }}
              suggestedDomain={suggestedDomain}
              autoDnsZones={autoDns}
            />
          }
        />

        <DomainNotices
          appId={project.id}
          domains={domains}
          serverIp={serverIp}
          serverIpv6={hints.serverIpv6}
        />

        <PendingList
          empty={domains.length === 0}
          emptyState={
            <EmptyState
              graphic={<AppNoDomainsArt />}
              title={t("emptyTitle")}
              docs="domains.overview"
              description={t("emptyDescription")}
            />
          }
        >
          <DomainTable
            domains={domains}
            autoDnsZones={autoDns}
            compose={composeForBrowser}
            isCompose={isComposeStack}
            showContainer={showContainer}
            suggestedDomain={suggestedDomain}
            serverIp={serverIp}
            serverIpv6={hints.serverIpv6}
            strays={hints.strays}
          >
            <PendingRows columns={showContainer ? 4 : 3} />
          </DomainTable>
        </PendingList>
      </div>
    </PendingCreateProvider>
  );
}
