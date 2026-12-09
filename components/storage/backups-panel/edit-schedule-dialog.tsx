"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { BackupScheduleFields } from "@/components/storage/backup-schedule-fields";
import { gqlAction } from "@/lib/graphql-client";
import { isValidSchedule } from "@/lib/schedule";
import type { BackupDTO } from "@/lib/data/backups/schedules";
import type { BackupTarget, Destination } from "./target";
import {
  DestinationField,
  NameField,
  type ScheduleFields,
} from "./schedule-fields";

export function EditScheduleDialog({
  schedule,
  target,
  destinations,
  canTestDestinations,
  open,
  onOpenChange,
}: {
  schedule: BackupDTO;
  target: BackupTarget;
  destinations: Destination[];
  canTestDestinations: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("backups.schedule");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [fields, setFields] = React.useState<ScheduleFields>({
    name: schedule.name,
    destinationId: schedule.destinationId,
    schedule: schedule.schedule,
    timezone: schedule.timezone || "UTC",
    retention: schedule.retentionCount,
  });

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    submit();
  }

  function submit() {
    onOpenChange(false);
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($id: ID!, $input: UpdateBackupScheduleInput!) { updateBackupSchedule(id: $id, input: $input) }`,
        {
          id: schedule.id,
          input: {
            name: fields.name,
            destinationId: fields.destinationId,
            schedule: fields.schedule,
            timezone: fields.timezone,
            retentionCount: fields.retention,
          },
        },
      );
      if (res.ok) toast.success(t("updated"));
      else {
        onOpenChange(true);
        toast.error(res.error);
      }
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("editTitle")}</DialogTitle>
          <DialogDescription>
            {t("editDescription", { kind: target.kind })}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <NameField
            value={fields.name}
            onChange={(v) => setFields((f) => ({ ...f, name: v }))}
            autoFocus
          />
          <DestinationField
            value={fields.destinationId}
            onChange={(v) => setFields((f) => ({ ...f, destinationId: v }))}
            target={target}
            destinations={destinations}
            canTestDestinations={canTestDestinations}
          />
          <BackupScheduleFields
            idPrefix="backup"
            schedule={fields.schedule}
            onScheduleChange={(cron) =>
              setFields((f) => ({ ...f, schedule: cron }))
            }
            timezone={fields.timezone}
            onTimezoneChange={(tz) =>
              setFields((f) => ({ ...f, timezone: tz }))
            }
            retention={fields.retention}
            onRetentionChange={(count) =>
              setFields((f) => ({ ...f, retention: count }))
            }
          />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                pending ||
                !fields.name.trim() ||
                !fields.destinationId ||
                !isValidSchedule(fields.schedule)
              }
            >
              {pending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                t("saveChanges")
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
