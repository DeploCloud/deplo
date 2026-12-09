import { useTranslations } from "next-intl";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { PickRoleArt } from "@/components/art/settings";

export function RolesIndexEmpty({ canManage }: { canManage: boolean }) {
  const t = useTranslations("members.roles");
  return (
    <EmptyState
      graphic={<PickRoleArt />}
      title={t("pickTitle")}
      docs="roles.overview"
      description={canManage ? t("pickManage") : t("pickView")}
    />
  );
}

export function RolesHeader() {
  const t = useTranslations("members.roles");
  return (
    <PageHeader
      docs="roles.overview"
      title={t("title")}
      description={t("description")}
    />
  );
}
