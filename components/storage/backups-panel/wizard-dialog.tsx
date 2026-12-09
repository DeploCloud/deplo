"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { WizardStepper } from "@/components/shared/wizard-stepper";
import { gqlAction } from "@/lib/graphql-client";
import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

export type BackupStepId = "target" | "destination" | "schedule";

export type BackupWizardStep<S extends BackupStepId> = {
  id: S;
  icon: React.ComponentType<{ className?: string }>;
};

export type CreateScheduleInput = {
  name: string;
  targetKind: "app" | "database";
  appId: string | null;
  databaseId: string | null;
  destinationId: string;
  schedule: string;
  timezone: string;
  retentionCount: number;
};

export function BackupWizardDialog<S extends BackupStepId>({
  steps,
  complete,
  open,
  onOpenChange,
  description,
  trigger,
  input,
  children,
}: {
  steps: BackupWizardStep<S>[];
  complete: Record<S, boolean>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  description: string;
  trigger?: React.ReactNode;
  input: () => CreateScheduleInput;
  children: (step: S) => React.ReactNode;
}) {
  const t = useTranslations("backups");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [step, setStep] = React.useState<S>(steps[0]!.id);
  const index = steps.findIndex((s) => s.id === step);
  const last = index === steps.length - 1;
  const StepIcon = steps[index]!.icon;
  const shown: BackupStepId = step;
  const stepper = steps.map((s) => {
    const id: BackupStepId = s.id;
    return { id: s.id, label: t(`wizard.steps.${id}`) };
  });

  function close() {
    onOpenChange(false);
    setTimeout(() => setStep(steps[0]!.id), 200);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending || !complete[step]) return;
    if (last) submit();
    else setStep(steps[index + 1]!.id);
  }

  function submit() {
    onOpenChange(false);
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($input: CreateBackupScheduleInput!) { createBackupSchedule(input: $input) }`,
        { input: input() },
      );
      if (res.ok) {
        toast.success(t("wizard.created"));
        close();
      } else {
        onOpenChange(true);
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
    >
      {trigger}
      <DialogContent selfManaged className="sm:max-w-lg">
        <DialogHeader className="space-y-0 pr-8">
          <DialogTitle className="sr-only">{t("wizard.title")}</DialogTitle>
          <DialogDescription className="sr-only">
            {description}
          </DialogDescription>
          <WizardStepper
            steps={stepper}
            current={step}
            reachable={(s) =>
              steps
                .slice(
                  0,
                  steps.findIndex((x) => x.id === s),
                )
                .every((x) => complete[x.id])
            }
            onSelect={setStep}
          />
        </DialogHeader>

        <form className="grid gap-4" onSubmit={onSubmit}>
          <AnimatedHeight className="mx-auto flex w-full max-w-md flex-col gap-5 py-2">
            <div className="flex flex-col items-center gap-2 text-center">
              <span className="flex size-10 items-center justify-center rounded-full bg-primary-wash-strong">
                <StepIcon className="size-5 text-primary" />
              </span>
              <h2 className="text-base font-semibold lg:text-lg">
                {t(`wizard.${shown}.title`)}
              </h2>
              <p className="text-sm text-balance text-muted-foreground">
                {t(`wizard.${shown}.blurb`)}
              </p>
            </div>
            {children(step)}
          </AnimatedHeight>

          <DialogFooter className="flex-row items-center justify-between">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setStep(steps[index - 1]!.id)}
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
              {last ? (
                <Button type="submit" disabled={pending || !complete[step]}>
                  {pending ? (
                    <Spinner className="size-4" />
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
