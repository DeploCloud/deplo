"use client";

import { ShieldAlert } from "lucide-react";
import { useTranslations, type createTranslator } from "next-intl";

import { ReaderTime } from "@/components/shared/reader-time";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import type { SecurityUpdatesStatus } from "@/lib/data/security-updates/settings";
import type { Messages } from "@/lib/i18n/catalog";
import { useFormats, type Formats } from "@/lib/i18n/format";

function statusLine(
  t: ReturnType<typeof createTranslator<Messages, "platform.securityUpdates">>,
  s: SecurityUpdatesStatus,
  f: Formats,
): string {
  if (s.failingSince)
    return t("failing", {
      since: f.full(s.failingSince),
    });
  return s.lastCheckedAt
    ? t("checked", { ago: f.timeAgo(s.lastCheckedAt) })
    : t("notChecked");
}

// Always on: it has no switch.
export function SecurityUpdatesCard({
  status,
}: {
  status: SecurityUpdatesStatus;
}) {
  const t = useTranslations("platform.securityUpdates");
  const f = useFormats();
  return (
    <SettingItem
      icon={ShieldAlert}
      title={t("title")}
      info={t("info")}
      docs="security.updatesPrivacy"
      description={<ReaderTime>{statusLine(t, status, f)}</ReaderTime>}
    />
  );
}
