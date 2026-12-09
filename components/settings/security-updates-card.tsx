"use client";

import { ShieldAlert } from "lucide-react";
import { useTranslations, type createTranslator } from "next-intl";

import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import type { SecurityUpdatesStatus } from "@/lib/data/security-updates/settings";
import { timeAgo } from "@/lib/utils";
import type { Messages } from "@/lib/i18n/catalog";

function statusLine(
  t: ReturnType<typeof createTranslator<Messages, "platform.securityUpdates">>,
  s: SecurityUpdatesStatus,
): string {
  if (s.failingSince)
    return t("failing", {
      since: new Date(s.failingSince).toLocaleString(),
    });
  return s.lastCheckedAt
    ? t("checked", { ago: timeAgo(s.lastCheckedAt) })
    : t("notChecked");
}

// Always on: it has no switch.
export function SecurityUpdatesCard({
  status,
}: {
  status: SecurityUpdatesStatus;
}) {
  const t = useTranslations("platform.securityUpdates");
  return (
    <SettingItem
      icon={ShieldAlert}
      title={t("title")}
      info={t("info")}
      docs="security.updatesPrivacy"
      description={statusLine(t, status)}
    />
  );
}
