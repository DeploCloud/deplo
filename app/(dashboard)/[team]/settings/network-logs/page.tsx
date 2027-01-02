import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { NetworkLogsPanel } from "@/components/settings/network-logs/network-logs-panel";
import { isOriginProfile } from "@/lib/data/origin/profile";
import { networkLogDays } from "@/lib/data/origin/server-setup";
import { isInstanceAdmin } from "@/lib/membership";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.networkLogs") }),
  };
}

export default async function SettingsNetworkLogsPage() {
  if (!(await isInstanceAdmin()) || !(await isOriginProfile())) notFound();
  return <NetworkLogsPanel days={await networkLogDays()} />;
}
