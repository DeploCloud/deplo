"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  BackupScheduleFields,
  useSuggestScheduleName,
} from "@/components/storage/backup-schedule-fields";
import { DestinationCombobox } from "@/components/storage/destination-combobox";
import { noun, type BackupTarget, type Destination } from "./target";

export type ScheduleFields = {
  name: string;
  destinationId: string;
  schedule: string;
  timezone: string;
  retention: number;
};

// A new schedule's name follows its frequency until someone types one.
export function useScheduleDraft(
  init: (suggestName: (cron: string) => string) => ScheduleFields,
) {
  const suggestName = useSuggestScheduleName();
  const [fields, setFields] = React.useState(() => init(suggestName));
  const [nameTouched, setNameTouched] = React.useState(false);
  return {
    fields,
    set: (patch: Partial<ScheduleFields>) =>
      setFields((f) => ({ ...f, ...patch })),
    setName: (name: string) => {
      setNameTouched(true);
      setFields((f) => ({ ...f, name }));
    },
    setSchedule: (schedule: string) =>
      setFields((f) => ({
        ...f,
        schedule,
        name: nameTouched ? f.name : suggestName(schedule),
      })),
  };
}

export type ScheduleDraft = ReturnType<typeof useScheduleDraft>;

export function ScheduleStep({
  idPrefix,
  draft,
}: {
  idPrefix: string;
  draft: ScheduleDraft;
}) {
  const { fields, set } = draft;
  return (
    <div className="space-y-4">
      <NameField
        id={`${idPrefix}-name`}
        value={fields.name}
        onChange={draft.setName}
      />
      <BackupScheduleFields
        idPrefix={idPrefix}
        schedule={fields.schedule}
        onScheduleChange={draft.setSchedule}
        timezone={fields.timezone}
        onTimezoneChange={(timezone) => set({ timezone })}
        retention={fields.retention}
        onRetentionChange={(retention) => set({ retention })}
      />
    </div>
  );
}

export function NameField({
  id = "backup-name",
  value,
  onChange,
  autoFocus,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) {
  const t = useTranslations("backups.fields");
  return (
    <div className="space-y-2">
      <FieldLabel htmlFor={id} info={t("nameInfo")} docs="backups.schedule">
        {t("name")}
      </FieldLabel>
      <Input
        id={id}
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
