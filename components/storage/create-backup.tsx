"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  Archive,
  Boxes,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Database as DatabaseIcon,
  Loader2,
  Plus,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { KindCard } from "@/components/shared/kind-card";
import { WizardStepper } from "@/components/shared/wizard-stepper";
import {
  BackupScheduleFields,
  DEFAULT_RETENTION,
  browserTimezone,
  useSuggestScheduleName,
} from "@/components/storage/backup-schedule-fields";
import { DestinationCombobox } from "@/components/storage/destination-combobox";
import {
  TargetCombobox,
  type BackupTargetOption,
} from "@/components/storage/target-combobox";
import { gqlAction } from "@/lib/graphql-client";
import {
  DEFAULT_SCHEDULE,
  isValidSchedule,
  spreadDailySchedule,
} from "@/lib/schedule";
import { cn } from "@/lib/utils";
import type { DestinationOption } from "@/lib/data/destinations/dto";

type TargetKind = "database" | "app";

type StepId = "target" | "destination" | "schedule";

const STEPS: { id: StepId }[] = [
  { id: "target" },
  { id: "destination" },
  { id: "schedule" },
];

const STEP_ICON: Record<StepId, React.ComponentType<{ className?: string }>> = {
  target: Boxes,
  destination: Archive,
  schedule: CalendarClock,
};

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
  const tc = useTranslations("common");
  const suggestScheduleName = useSuggestScheduleName();
  const router = useRouter();
  const [open, setOpen] = React.useState(autoOpen && canCreate);
  const [pending, startTransition] = React.useTransition();
  const [step, setStep] = React.useState<StepId>("target");

  React.useEffect(() => {
    if (autoOpen) router.replace("/storage", { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [name, setName] = React.useState(() =>
    suggestScheduleName(DEFAULT_SCHEDULE),
  );
  const [nameTouched, setNameTouched] = React.useState(false);
  const [targetKind, setTargetKind] = React.useState<TargetKind>(
    services.length === 0 && databases.length > 0 ? "database" : "app",
  );
  const [databaseId, setDatabaseId] = React.useState<string>(
    databases[0]?.id ?? "",
  );
  const [appId, setAppId] = React.useState<string>(services[0]?.id ?? "");
  const [destinationId, setDestinationId] = React.useState<string>(
    destinations[0]?.id ?? "",
  );
  const [schedule, setSchedule] = React.useState(() =>
    spreadDailySchedule(services[0]?.id ?? databases[0]?.id ?? ""),
  );
  const [timezone, setTimezone] = React.useState(browserTimezone);
  const [retention, setRetention] = React.useState(DEFAULT_RETENTION);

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
    destination: !!destinationId,
    schedule: !!name.trim() && isValidSchedule(schedule),
  };
  const index = STEPS.findIndex((s) => s.id === step);
  const steps = STEPS.map((s) => ({ ...s, label: t(`wizard.steps.${s.id}`) }));
  const StepIcon = STEP_ICON[step];
  const title = t(`wizard.${step}.title`);
  const blurb = t(`wizard.${step}.blurb`);

  function close() {
    setOpen(false);
    setTimeout(() => setStep("target"), 200);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || !complete[step]) return;
    if (step === "schedule") submit();
    else setStep(STEPS[index + 1]!.id);
  }

  function submit() {
    setOpen(false);
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($input: CreateBackupScheduleInput!) { createBackupSchedule(input: $input) }`,
        {
          input: {
            name,
            targetKind,
            databaseId: targetKind === "database" ? databaseId || null : null,
            appId: targetKind === "app" ? appId || null : null,
            destinationId,
            schedule,
            timezone,
            retentionCount: retention,
          },
        },
      );
      if (res.ok) {
        toast.success(t("wizard.created"));
        close();
      } else {
        setOpen(true);
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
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
      <DialogContent selfManaged className="sm:max-w-lg">
        <DialogHeader className="space-y-0 pr-8">
          <DialogTitle className="sr-only">{t("wizard.title")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("wizard.anyDescription")}
          </DialogDescription>
          <WizardStepper
            steps={steps}
            current={step}
            reachable={(s) =>
              STEPS.slice(
                0,
                STEPS.findIndex((x) => x.id === s),
              ).every((x) => complete[x.id])
            }
            onSelect={setStep}
          />
        </DialogHeader>

        <form onSubmit={onSubmit} className="grid gap-4">
          <AnimatedHeight className="mx-auto flex w-full max-w-md flex-col gap-5 py-2">
            <div className="flex flex-col items-center gap-2 text-center">
              <span className="flex size-10 items-center justify-center rounded-full bg-primary-wash-strong">
                <StepIcon className="size-5 text-primary" />
              </span>
              <h2 className="text-base font-semibold lg:text-lg">{title}</h2>
              <p className="text-sm text-balance text-muted-foreground">
                {blurb}
              </p>
            </div>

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
                  value={destinationId}
                  onChange={setDestinationId}
                  sameDiskServerId={targetServerId}
                  sameDiskNoun={targetKind === "database" ? "database" : "app"}
                  canProbe={canTestDestinations}
                />
              </div>
            )}

            {step === "schedule" && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <FieldLabel
                    htmlFor="new-backup-name"
                    info={t("fields.nameInfo")}
                    docs="backups.schedule"
                  >
                    {t("fields.name")}
                  </FieldLabel>
                  <Input
                    id="new-backup-name"
                    value={name}
                    onChange={(e) => {
                      setNameTouched(true);
                      setName(e.target.value);
                    }}
                  />
                </div>
                <BackupScheduleFields
                  idPrefix="new-backup"
                  schedule={schedule}
                  onScheduleChange={(cron) => {
                    setSchedule(cron);
                    if (!nameTouched) setName(suggestScheduleName(cron));
                  }}
                  timezone={timezone}
                  onTimezoneChange={setTimezone}
                  retention={retention}
                  onRetentionChange={setRetention}
                />
              </div>
            )}
          </AnimatedHeight>

          <DialogFooter className="flex-row items-center justify-between">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setStep(STEPS[index - 1]!.id)}
              disabled={index === 0 || pending}
              className={cn(index === 0 && "invisible")}
            >
              <ChevronLeft className="size-4" />
              {tc("back")}
            </Button>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={close}
                disabled={pending}
              >
                {tc("cancel")}
              </Button>
              {step === "schedule" ? (
                <Button type="submit" disabled={pending || !complete.schedule}>
                  {pending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    t("wizard.create")
                  )}
                </Button>
              ) : (
                <Button type="submit" disabled={!complete[step]}>
                  {tc("continue")}
                  <ChevronRight className="size-4" />
                </Button>
              )}
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
