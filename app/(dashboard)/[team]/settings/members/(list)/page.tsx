import { getTranslations } from "next-intl/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import {
  hasCapability,
  isInstanceAdmin,
  reachesWholeTeam,
} from "@/lib/membership";
import { listMembers } from "@/lib/data/members/roster";
import { withRequestLocale } from "@/lib/i18n/request";
import { instanceAdminNames } from "@/lib/data/members/instance-admins";
import { OutsideYourAccess } from "@/components/shared/outside-your-access";
import { MembersManager } from "@/components/members/members-manager";
import { MembersLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.members") }),
  };
}

export default async function MembersPage() {
  if (!(await reachesWholeTeam())) {
    const t = await getTranslations("members.list");
    return (
      <OutsideYourAccess
        graphic={<MembersLockedArt />}
        title={t("title")}
        description={t("description")}
      />
    );
  }

  const [user, members, canManage, isAdmin] = await Promise.all([
    getCurrentUser(),
    withRequestLocale(listMembers)(),
    hasCapability("manage_members"),
    isInstanceAdmin(),
  ]);

  return (
    <MembersManager
      members={members}
      currentUserId={user?.id ?? ""}
      canManage={canManage}
      isAdmin={isAdmin}
      adminNames={canManage && !isAdmin ? await instanceAdminNames() : []}
    />
  );
}
