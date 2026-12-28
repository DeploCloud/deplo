import { getTranslations } from "next-intl/server";

import { hasCapability, reachesWholeTeam } from "@/lib/membership";
import {
  getWebPushPublicKey,
  listNotificationChannels,
} from "@/lib/data/notifications";
import { getTeamIdentity } from "@/lib/data/teams";
import { OutsideYourAccess } from "@/components/shared/outside-your-access";
import { ExtensionSlots } from "@/components/extensions/extension-slots";
import { NotificationsPanel } from "@/components/settings/notifications-panel";
import { NotificationsLockedArt } from "@/components/art/access";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.notifications") }),
  };
}

export default async function SettingsNotificationsPage() {
  const canManage = await hasCapability("manage_notifications");
  const t = await getTranslations("integrations.notifications");
  if (!(await reachesWholeTeam()) || !canManage)
    return (
      <OutsideYourAccess
        graphic={<NotificationsLockedArt />}
        title={t("title")}
        description={t("description")}
        what={t("outsideWhat")}
      />
    );
  const [channels, vapidPublicKey, team] = await Promise.all([
    listNotificationChannels(),
    getWebPushPublicKey(),
    getTeamIdentity(),
  ]);

  return (
    <ExtensionSlots of={{ "notifications.add": [] }}>
      <NotificationsPanel
        initial={channels}
        vapidPublicKey={vapidPublicKey}
        canManage={canManage}
        team={team}
      />
    </ExtensionSlots>
  );
}
