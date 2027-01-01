import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { hasCapability } from "@/lib/membership";
import { getRole } from "@/lib/data/roles/role-list";
import { withRequestLocale } from "@/lib/i18n/request";
import { extensionPermissionGroups } from "@/lib/data/roles/extension-grants";
import { listTeamScopeTree } from "@/lib/data/tokens/scope-tree";
import { RoleEditor } from "@/components/settings/roles/role-editor";

export async function generateMetadata(
  props: PageProps<"/[team]/settings/roles/[id]">,
) {
  const { id } = await props.params;
  const [role, t] = await Promise.all([
    withRequestLocale(getRole)(id).catch(() => null),
    getTranslations("shell.nav"),
  ]);
  return {
    title: t("group.settingsSection", {
      section: role ? role.name : t("label.roles"),
    }),
  };
}

export default async function RolePage(
  props: PageProps<"/[team]/settings/roles/[id]">,
) {
  const { id } = await props.params;
  const [role, canManage, tree, extensions] = await Promise.all([
    withRequestLocale(getRole)(id),
    hasCapability("manage_roles"),
    listTeamScopeTree(),
    getLocale().then(extensionPermissionGroups),
  ]);
  if (!role) notFound();

  return (
    <RoleEditor
      mode="edit"
      role={role}
      canManage={canManage}
      tree={tree}
      extensions={extensions}
    />
  );
}
