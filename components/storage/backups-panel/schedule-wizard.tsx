"use client";

import { useTranslations } from "next-intl";
import { Archive, CalendarClock } from "lucide-react";
import { DEFAULT_RETENTION } from "@/components/storage/backup-schedule-fields";
import { browserTimezone } from "@/components/servers/browser-timezone";
import { DEFAULT_SCHEDULE, isValidSchedule } from "@/lib/schedule";
import type { BackupTarget, Destination } from "./target";
import {
  DestinationField,
  ScheduleStep,
  useScheduleDraft,
} from "./schedule-fields";
import { BackupWizardDialog, type BackupWizardStep } from "./wizard-dialog";

type StepId = "destination" | "schedule";

const STEPS: BackupWizardStep<StepId>[] = [
  { id: "destination", icon: Archive },
  { id: "schedule", icon: CalendarClock },
];

export function ScheduleBackup({
  target,
  destinations,
  canTestDestinations,
  open,
  onOpenChange,
}: {
  target: BackupTarget;
  destinations: Destination[];
  canTestDestinations: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("backups");
  const draft = useScheduleDraft((suggestName) => ({
    name: suggestName(DEFAULT_SCHEDULE),
    destinationId: destinations[0]?.id ?? "",
    schedule: DEFAULT_SCHEDULE,
    timezone: browserTimezone(),
    retention: DEFAULT_RETENTION,
  }));
  const { fields } = draft;
  const complete: Record<StepId, boolean> = {
    destination: !!fields.destinationId,
    schedule: !!fields.name.trim() && isValidSchedule(fields.schedule),
  };

  return (
    <BackupWizardDialog
      steps={STEPS}
      complete={complete}
      open={open}
      onOpenChange={onOpenChange}
      description={t("wizard.targetDescription", { kind: target.kind })}
      input={() => ({
        name: fields.name,
        targetKind: target.kind,
        appId: target.kind === "app" ? target.id : null,
        databaseId: target.kind === "database" ? target.id : null,
        destinationId: fields.destinationId,
        schedule: fields.schedule,
        timezone: fields.timezone,
        retentionCount: fields.retention,
      })}
    >
      {(step) =>
        step === "destination" ? (
          <DestinationField
            value={fields.destinationId}
            onChange={(destinationId) => draft.set({ destinationId })}
            target={target}
            destinations={destinations}
            canTestDestinations={canTestDestinations}
          />
        ) : (
          <ScheduleStep idPrefix="backup" draft={draft} />
        )
      }
    </BackupWizardDialog>
  );
}
