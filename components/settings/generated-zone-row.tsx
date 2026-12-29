"use client";

import { Link2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { StackField } from "@/components/settings/deplo-settings-panel/general-parts";
import { useSavedDraft } from "@/components/shared/save-bar/save-bar";
import { gqlAction } from "@/lib/graphql-client";
import { WILDCARD_DOMAIN } from "@/lib/domains/wildcard-dns";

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
    <StackField
      id="generated-zone-row"
      changed={draft.dirty}
      title={t("title")}
      htmlFor="generated-zone"
      info={
        <>
          {t("description")} {t("info")}
        </>
      }
      docs="instance.appAddresses"
    >
      <div className="relative">
        <Link2 className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted-foreground" />
        <Input
          id="generated-zone"
          value={draft.value}
          onChange={(e) => draft.set(e.target.value)}
          placeholder={WILDCARD_DOMAIN}
          autoComplete="off"
          spellCheck={false}
          className="h-11 ps-10"
        />
      </div>
    </StackField>
  );
}
