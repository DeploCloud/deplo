"use client";

import { CircleArrowUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { SettingsLoading } from "@/components/apps/settings/settings-loading";
import { StoreUpdates } from "@/components/apps/settings/store-updates";

export default function Loading() {
  const t = useTranslations("shell.nav.label");
  return (
    <SettingsLoading className="space-y-4">
      <SettingsSection
        icon={CircleArrowUp}
        title={t("updates")}
        docs="store.updates"
      />
      <StoreUpdates
        appId=""
        version="1.0.0"
        autoUpdate
        next={null}
        nextBlocked={null}
        notCopied={null}
        last={null}
        running
      />
    </SettingsLoading>
  );
}
