import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { shuffleConstellation } from "@/components/templates/constellation";
import { toStoreTemplate } from "@/components/templates/template-card";
import { TemplateStore } from "@/components/templates/template-store";
import { hasCapability } from "@/lib/membership";
import { resolveOverviewPlacement } from "@/lib/data/placement";
import { placementFromSearchParams } from "@/lib/overview-links";
import { getStorefront, listCatalog } from "@/lib/templates/catalog";
import { CatalogOfflineArt } from "@/components/art/team";

export async function generateMetadata() {
  const t = await getTranslations("templates");
  return { title: t("title") };
}

export default async function TemplatesPage(
  props: PageProps<"/[team]/templates">,
) {
  const searchParams = await props.searchParams;

  const [placement, canDeploy] = await Promise.all([
    resolveOverviewPlacement(placementFromSearchParams(searchParams)),
    hasCapability("create_apps"),
  ]);

  const [templates, storefront] = await Promise.all([
    listCatalog().catch(() => null),
    getStorefront(),
  ]);
  const t = await getTranslations("templates");
  if (!templates)
    return (
      <div className="space-y-6">
        <PageHeader title={t("title")} docs="deploy.fromTemplate" />
        <EmptyState
          graphic={<CatalogOfflineArt />}
          title={t("offline.title")}
          description={t("offline.description")}
        />
      </div>
    );

  return (
    <TemplateStore
      templates={templates.map(toStoreTemplate)}
      storefront={{
        ...storefront,
        // Per request on the server, so the browser hydrates the same order.
        constellation: shuffleConstellation(storefront.constellation),
      }}
      canDeploy={canDeploy}
      placement={placement}
    />
  );
}
