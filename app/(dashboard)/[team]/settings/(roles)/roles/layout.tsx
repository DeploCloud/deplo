import { getTranslations } from "next-intl/server";
import { hasCapability, reachesWholeTeam } from "@/lib/membership";
import { listRoles } from "@/lib/data/roles/role-list";
import { withRequestLocale } from "@/lib/i18n/request";
import { RolesHeader } from "@/components/settings/roles/roles-frame";
import { OutsideYourAccess } from "@/components/shared/outside-your-access";
import { RolesRail } from "@/components/settings/roles/roles-rail";
import { RolesLockedArt } from "@/components/art/access";

export default async function RolesLayout({
  children,
}: LayoutProps<"/[team]/settings/roles">) {
  if (!(await reachesWholeTeam())) {
    const t = await getTranslations("members.roles");
    return (
      <OutsideYourAccess
        graphic={<RolesLockedArt />}
        title={t("title")}
        description={t("description")}
      />
    );
  }

  const [roles, canManage] = await Promise.all([
    withRequestLocale(listRoles)(),
    hasCapability("manage_roles"),
  ]);

  return (
    <div className="space-y-6">
      <RolesHeader />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(220px,260px)_1fr]">
        <RolesRail roles={roles} canManage={canManage} />
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
