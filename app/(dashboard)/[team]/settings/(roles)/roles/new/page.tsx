import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { hasCapability } from "@/lib/membership";
import { getRole } from "@/lib/data/roles/role-list";
import { withRequestLocale } from "@/lib/i18n/request";
import { extensionPermissionGroups } from "@/lib/data/roles/extension-grants";
import { listTeamScopeTree } from "@/lib/data/tokens/scope-tree";
import { RoleEditor } from "@/components/settings/roles/role-editor";

export async function generateMetadata() {
  const [nav, t] = await Promise.all([
    getTranslations("shell.nav"),
    getTranslations("members.roles"),
  ]);
  return { title: nav("group.settingsSection", { section: t("newTitle") }) };
}

export default async function NewRolePage(
  props: PageProps<"/[team]/settings/roles/new">,
) {
  const { team } = await props.params;
  const sp = await props.searchParams;
  const from = Array.isArray(sp.from) ? sp.from[0] : sp.from;
  const canManage = await hasCapability("manage_roles");
  if (!canManage) redirect(`/${team}/settings/roles`);
  const [basedOn, tree, extensions] = await Promise.all([
    from ? withRequestLocale(getRole)(from) : null,
    listTeamScopeTree(),
    getLocale().then(extensionPermissionGroups),
  ]);

  return (
    <RoleEditor
      mode="create"
      basedOn={basedOn}
      canManage
      tree={tree}
      extensions={extensions}
    />
  );
}
