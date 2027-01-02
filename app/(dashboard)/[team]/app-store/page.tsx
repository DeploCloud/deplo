import { getLocale, getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { toStoreTemplate } from "@/components/templates/store-template";
import { TemplateStore } from "@/components/templates/template-store";
import { hasCapabilityAnywhere } from "@/lib/membership";
import { resolveOverviewPlacement } from "@/lib/data/placement";
import { placementFromSearchParams } from "@/lib/overview-links";
import { getStorefront, listCatalog } from "@/lib/templates/catalog";
import { CatalogOfflineArt } from "@/components/art/team";

export async function generateMetadata() {
  const t = await getTranslations("templates");
  return { title: t("title") };
}

export default async function TemplatesPage(
  props: PageProps<"/[team]/app-store">,
) {
  const searchParams = await props.searchParams;

  const [placement, canDeploy] = await Promise.all([
    resolveOverviewPlacement(placementFromSearchParams(searchParams)),
    hasCapabilityAnywhere("create_apps"),
  ]);

  const locale = await getLocale();
  const [templates, storefront] = await Promise.all([
    listCatalog(locale).catch(() => null),
    getStorefront(locale),
  ]);
  const t = await getTranslations("templates");
  if (!templates)
    return (
      <div className="space-y-6">
        <PageHeader title={t("title")} docs="deploy.appStore" />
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
      storefront={storefront}
      canDeploy={canDeploy}
      placement={placement}
    />
  );
}
