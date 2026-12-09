"use client";

import { ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { RowNotice, Section, ToggleRow } from "./section-shell";

export function PermissionsSection({
  admin,
  onAdminChange,
  exposePorts,
  onExposePortsChange,
  mountHostVolumes,
  onMountHostVolumesChange,
  configureTraefik,
  onConfigureTraefikChange,
  isSelf,
  ownerLocked,
  ownerFlagsLocked,
  advancedOpen,
  onAdvancedOpenChange,
}: {
  admin: boolean;
  onAdminChange: (v: boolean) => void;
  exposePorts: boolean;
  onExposePortsChange: (v: boolean) => void;
  mountHostVolumes: boolean;
  onMountHostVolumesChange: (v: boolean) => void;
  configureTraefik: boolean;
  onConfigureTraefikChange: (v: boolean) => void;
  isSelf: boolean;
  ownerLocked: boolean;
  ownerFlagsLocked: boolean;
  advancedOpen: boolean;
  onAdvancedOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("account.userEditor.permissions");
  const tm = useTranslations("members");
  const tg = useTranslations("permissions.grants");
  const withAdminNote = (text: string) =>
    admin ? (
      <>
        {text}
        <span className="mt-1.5 block">{t("adminNote")}</span>
      </>
    ) : (
      text
    );

  return (
    <Section
      icon={ShieldCheck}
      title={t("title")}
      info={t("info")}
      docs="instance.admin"
    >
      <div>
        <ToggleRow
          title={tm("instanceAdmin")}
          info={t("adminInfo")}
          docs="instance.admin"
          checked={admin}
          disabled={isSelf || ownerFlagsLocked}
          onChange={onAdminChange}
          attached={ownerFlagsLocked || isSelf}
        />
        {(ownerFlagsLocked || isSelf) && (
          <RowNotice tone={ownerFlagsLocked ? "warning" : "muted"}>
            {ownerFlagsLocked ? t("ownerAlwaysAdmin") : t("notYourOwn")}
          </RowNotice>
        )}
      </div>

      <Accordion
        type="single"
        collapsible
        value={advancedOpen ? "advanced" : ""}
        onValueChange={(v) => onAdvancedOpenChange(v === "advanced")}
      >
        <AccordionItem value="advanced" className="border-none">
          <AccordionTrigger className="py-1 text-xs text-muted-foreground hover:no-underline">
            {t("advanced")}
          </AccordionTrigger>
          <AccordionContent className="space-y-2 pt-1 pb-1">
            <ToggleRow
              title={t("ports")}
              info={withAdminNote(t("portsInfo"))}
              docs="hostAccess.ports"
              checked={admin || exposePorts}
              disabled={admin || ownerLocked}
              onChange={onExposePortsChange}
            />
            <ToggleRow
              title={tg("mountHostVolumes")}
              info={withAdminNote(t("foldersInfo"))}
              docs="hostAccess.gated"
              checked={admin || mountHostVolumes}
              disabled={admin || ownerLocked}
              onChange={onMountHostVolumesChange}
            />
            <ToggleRow
              title={t("traefik")}
              info={withAdminNote(t("traefikInfo"))}
              docs="instance.admin"
              checked={admin || configureTraefik}
              disabled={admin || ownerLocked}
              onChange={onConfigureTraefikChange}
            />
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </Section>
  );
}
