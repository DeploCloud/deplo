import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { isInstanceAdmin } from "@/lib/membership";
import { listAllUsers } from "@/lib/data/members/instance-users";
import { listRegistrationLinks } from "@/lib/data/members/registration-links";
import { UsersPanel } from "@/components/settings/users-panel";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return { title: t("group.settingsSection", { section: t("label.users") }) };
}

export default async function SettingsUsersPage() {
  if (!(await isInstanceAdmin())) notFound();

  const [user, users, registrationLinks] = await Promise.all([
    getCurrentUser(),
    listAllUsers(),
    listRegistrationLinks(),
  ]);

  return (
    <UsersPanel
      users={users}
      links={registrationLinks}
      currentUserId={user?.id ?? ""}
    />
  );
}
