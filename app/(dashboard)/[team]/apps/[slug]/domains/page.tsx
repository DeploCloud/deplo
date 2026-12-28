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
import { usesComposeStack } from "@/lib/utils";
import { EmptyState } from "@/components/shared/empty-state";
import { ExtensionSlots } from "@/components/extensions/extension-slots";
import { SlotButtons } from "@/components/extensions/slot-panel";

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
  const [domains, serverIp, zones, zone] = await Promise.all([
    listDomains(project.id),
    serverIpForApp(project.id),
    autoDnsZones(),
    generatedDomainZone(),
  ]);
  // Not awaited: a silent name server takes seconds to give up.
  const hints = domainDnsHints(project.id, domains);
  const autoDns = zones.map((z) => z.zoneName);
  const suggestedDomain = serverIp
    ? productionDomain(project.slug, serverIp, zone)
    : undefined;
  const isComposeStack = usesComposeStack(project);
  const services = composeServiceNames(project.compose);
  const containerCount = isComposeStack ? services.length : 1;
  const showContainer =
    containerCount > 1 ||
    (isComposeStack && domains.some((d) => !(d.service ?? "").trim()));

  return (
    <ExtensionSlots
      of={{
        "app.domains": [project.id],
        "domain.badge": domains.map((d) => d.id),
      }}
    >
      <PendingCreateProvider count={domains.length}>
        <div className="space-y-4">
          <DomainsIntro
            note={
              !serverIp && (
                <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
                  {t("noGeneratedAddress")}
                </p>
              )
            }
            action={
              <div className="flex shrink-0 items-center gap-2">
                <SlotButtons
                  slot="app.domains"
                  id={project.id}
                  on={{ appId: project.id, name: project.name }}
                />
                <AddDomain
                  project={{
                    id: project.id,
                    name: project.name,
                    services,
                    defaultPort: project.build.port,
                  }}
                  suggestedDomain={suggestedDomain}
                  autoDnsZones={autoDns}
                />
              </div>
            }
          />

          <DomainNotices
            appId={project.id}
            domains={domains}
            serverIp={serverIp}
            hints={hints}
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
              services={services}
              isCompose={isComposeStack}
              showContainer={showContainer}
              suggestedDomain={suggestedDomain}
              serverIp={serverIp}
              hints={hints}
            >
              <PendingRows columns={showContainer ? 4 : 3} />
            </DomainTable>
          </PendingList>
        </div>
      </PendingCreateProvider>
    </ExtensionSlots>
  );
}
