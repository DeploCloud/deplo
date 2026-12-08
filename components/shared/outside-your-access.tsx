import { useTranslations } from "next-intl";

import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";

export function OutsideYourAccess({
  title,
  description,
  what,
  graphic,
}: {
  title: string;
  description: string;
  what: string;
  graphic: React.ReactNode;
}) {
  const t = useTranslations("shared.outsideAccess");
  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        description={description}
        docs="roles.floorCeiling"
      />
      <EmptyState
        graphic={graphic}
        title={t("title")}
        description={t("description", { what })}
      />
    </div>
  );
}
