"use client";

import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { FieldLabel } from "@/components/ui/info-tip";
import { DestinationCombobox } from "@/components/storage/destination-combobox";
import { noun, type BackupTarget, type Destination } from "./target";

export type ScheduleFields = {
  name: string;
  destinationId: string;
  schedule: string;
  timezone: string;
  retention: number;
};

export function NameField({
  value,
  onChange,
  autoFocus,
}: {
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) {
  const t = useTranslations("backups.fields");
  return (
    <div className="space-y-2">
      <FieldLabel
        htmlFor="backup-name"
        info={t("nameInfo")}
        docs="backups.schedule"
      >
        {t("name")}
      </FieldLabel>
      <Input
        id="backup-name"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoFocus={autoFocus}
      />
    </div>
  );
}

export function DestinationField({
  value,
  onChange,
  target,
  destinations,
  canTestDestinations,
}: {
  value: string;
  onChange: (value: string) => void;
  target: BackupTarget;
  destinations: Destination[];
  canTestDestinations: boolean;
}) {
  const t = useTranslations("backups.fields");
  return (
    <div className="space-y-2">
      <FieldLabel
        htmlFor="backup-destination"
        info={t("destinationInfo.scheduled")}
        docs="backups.destinations"
      >
        {t("destination")}
      </FieldLabel>
      <DestinationCombobox
        id="backup-destination"
        destinations={destinations}
        value={value}
        onChange={onChange}
        sameDiskServerId={target.serverId}
        sameDiskNoun={noun(target)}
        canProbe={canTestDestinations}
      />
    </div>
  );
}
