import { getTranslations } from "next-intl/server";
import { hasCapability } from "@/lib/membership";
import { RolesIndexEmpty } from "@/components/settings/roles/roles-frame";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return { title: t("group.settingsSection", { section: t("label.roles") }) };
}

export default async function RolesIndexPage() {
  return <RolesIndexEmpty canManage={await hasCapability("manage_roles")} />;
}
