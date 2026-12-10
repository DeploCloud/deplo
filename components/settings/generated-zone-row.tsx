"use client";

import { Globe } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { SettingItem } from "@/components/settings/deplo-settings-panel/setting-item";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";
import { WILDCARD_DOMAIN } from "@/lib/wildcard-dns";

export function GeneratedZoneRow({ zone }: { zone: string | null }) {
  const t = useTranslations("platform.generatedZone");
  const draft = useSavedDraft(zone ?? "", {
    anchor: "generated-zone-row",
    save: (value) =>
      gqlAction(
        `mutation($zone: String) {
           setGeneratedDomainZone(zone: $zone) { generatedDomainZone }
         }`,
        { zone: value.trim() || null },
      ),
  });

  return (
    <SettingItem
      id="generated-zone-row"
      changed={draft.dirty}
      icon={Globe}
      title={t("title")}
      htmlFor="generated-zone"
      info={t("info")}
      docs="instance.appAddresses"
      description={t("description")}
      control={
        <Input
          id="generated-zone"
          value={draft.value}
          onChange={(e) => draft.set(e.target.value)}
          placeholder={WILDCARD_DOMAIN}
          autoComplete="off"
          spellCheck={false}
          className="w-full sm:w-56"
        />
      }
    />
  );
}
