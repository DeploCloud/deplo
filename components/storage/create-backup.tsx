"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { useTranslations } from "next-intl";
import {
  Archive,
  Boxes,
  CalendarClock,
  Database as DatabaseIcon,
  Plus,
} from "lucide-react";
import { DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { KindCard } from "@/components/shared/kind-card";
import { DEFAULT_RETENTION } from "@/components/storage/backup-schedule-fields";
import { browserTimezone } from "@/components/servers/browser-timezone";
import {
  ScheduleStep,
  useScheduleDraft,
} from "@/components/storage/backups-panel/schedule-fields";
import {
  BackupWizardDialog,
  type BackupWizardStep,
} from "@/components/storage/backups-panel/wizard-dialog";
import { DestinationCombobox } from "@/components/storage/destination-combobox";
import {
  TargetCombobox,
  type BackupTargetOption,
} from "@/components/storage/target-combobox";
import {
  DEFAULT_SCHEDULE,
  isValidSchedule,
  spreadDailySchedule,
} from "@/lib/schedule";
import type { DestinationOption } from "@/lib/data/destinations/dto";

type TargetKind = "database" | "app";

type StepId = "target" | "destination" | "schedule";

const STEPS: BackupWizardStep<StepId>[] = [
  { id: "target", icon: Boxes },
  { id: "destination", icon: Archive },
  { id: "schedule", icon: CalendarClock },
];

export function CreateBackup({
  databases,
  services = [],
  destinations,
  canCreate = true,
  canTestDestinations = false,
  autoOpen = false,
  size = "default",
}: {
  databases: BackupTargetOption[];
  services?: BackupTargetOption[];
  destinations: DestinationOption[];
  canCreate?: boolean;
  canTestDestinations?: boolean;
  autoOpen?: boolean;
  size?: "sm" | "default";
}) {
  const t = useTranslations("backups");
  const router = useRouter();
  const [open, setOpen] = React.useState(autoOpen && canCreate);

  // Without the tab the page falls back to Databases and unmounts this dialog.
  React.useEffect(() => {
    if (autoOpen) router.replace("/storage?tab=backups", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [targetKind, setTargetKind] = React.useState<TargetKind>(
    services.length === 0 && databases.length > 0 ? "database" : "app",
  );
  const [databaseId, setDatabaseId] = React.useState<string>(
    databases[0]?.id ?? "",
  );
  const [appId, setAppId] = React.useState<string>(services[0]?.id ?? "");
  const draft = useScheduleDraft((suggestName) => ({
    name: suggestName(DEFAULT_SCHEDULE),
    destinationId: destinations[0]?.id ?? "",
    schedule: spreadDailySchedule(services[0]?.id ?? databases[0]?.id ?? ""),
    timezone: browserTimezone(),
    retention: DEFAULT_RETENTION,
  }));
  const { fields } = draft;

  const noDeps = destinations.length === 0;
  const blocked = !canCreate
    ? t("denied.schedule")
    : noDeps
      ? t("menu.addDestinationFirst")
      : null;
  const targetId = targetKind === "database" ? databaseId : appId;
  const targetServerId =
    (targetKind === "database" ? databases : services).find(
      (t) => t.id === targetId,
    )?.serverId ?? null;

  const complete: Record<StepId, boolean> = {
    target: !!targetId,
    destination: !!fields.destinationId,
    schedule: !!fields.name.trim() && isValidSchedule(fields.schedule),
  };

  return (
    <BackupWizardDialog
      steps={STEPS}
      complete={complete}
      open={open}
      onOpenChange={setOpen}
      description={t("wizard.anyDescription")}
      input={() => ({
        name: fields.name,
        targetKind,
        databaseId: targetKind === "database" ? databaseId || null : null,
        appId: targetKind === "app" ? appId || null : null,
        destinationId: fields.destinationId,
        schedule: fields.schedule,
        timezone: fields.timezone,
        retentionCount: fields.retention,
      })}
      trigger={
        <Tooltip>
          <TooltipTrigger asChild>
            {blocked ? (
              <span tabIndex={0}>
                <Button size={size} disabled>
                  <Plus className="size-4" />
                  {t("wizard.newBackup")}
                </Button>
              </span>
            ) : (
              <DialogTrigger asChild>
                <Button size={size}>
                  <Plus className="size-4" />
                  {t("wizard.newBackup")}
                </Button>
              </DialogTrigger>
            )}
          </TooltipTrigger>
          <TooltipContent>{blocked ?? t("wizard.title")}</TooltipContent>
        </Tooltip>
      }
    >
      {(step) => (
        <>
          {step === "target" && (
            <div className="space-y-4">
              <div
                role="radiogroup"
                aria-label={t("wizard.whatToBackUp")}
                className="grid gap-3 sm:grid-cols-2"
              >
                <KindCard
                  title={t("wizard.app")}
                  caption={t("wizard.appCaption")}
                  icon={<Boxes className="size-4" />}
                  selected={targetKind === "app"}
                  disabled={services.length === 0}
                  disabledNote={t("wizard.noApps")}
                  onSelect={() => setTargetKind("app")}
                />
                <KindCard
                  title={t("wizard.database")}
                  caption={t("wizard.databaseCaption")}
                  icon={<DatabaseIcon className="size-4" />}
                  selected={targetKind === "database"}
                  disabled={databases.length === 0}
                  disabledNote={t("wizard.noDatabases")}
                  onSelect={() => setTargetKind("database")}
                />
              </div>
              <div className="space-y-2">
                {targetKind === "database" ? (
                  <>
                    <FieldLabel htmlFor="new-backup-database">
                      {t("wizard.database")}
                    </FieldLabel>
                    <TargetCombobox
                      id="new-backup-database"
                      kind="database"
                      targets={databases}
                      value={databaseId}
                      onChange={setDatabaseId}
                    />
                  </>
                ) : (
                  <>
                    <FieldLabel htmlFor="new-backup-app">
                      {t("wizard.app")}
                    </FieldLabel>
                    <TargetCombobox
                      id="new-backup-app"
                      kind="app"
                      targets={services}
                      value={appId}
                      onChange={setAppId}
                    />
                  </>
                )}
              </div>
            </div>
          )}

          {step === "destination" && (
            <div className="space-y-2">
              <FieldLabel
                htmlFor="new-backup-destination"
                info={t("fields.destinationInfo.archives")}
                docs="backups.destinations"
              >
                {t("fields.destination")}
              </FieldLabel>
              <DestinationCombobox
                id="new-backup-destination"
                destinations={destinations}
                value={fields.destinationId}
                onChange={(destinationId) => draft.set({ destinationId })}
                sameDiskServerId={targetServerId}
                sameDiskNoun={targetKind === "database" ? "database" : "app"}
                canProbe={canTestDestinations}
              />
            </div>
          )}
          {step === "schedule" && (
            <ScheduleStep idPrefix="new-backup" draft={draft} />
          )}
        </>
      )}
    </BackupWizardDialog>
  );
}
