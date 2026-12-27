"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { Play, Pencil, Trash2, MoreHorizontal, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { FieldLabel } from "@/components/ui/info-tip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDialogTarget } from "@/components/shared/use-dialog-target";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { RestoreRunsDialog } from "@/components/storage/restore-runs-dialog";
import { DestinationCombobox } from "@/components/storage/destination-combobox";
import { BackupScheduleFields } from "@/components/storage/backup-schedule-fields";
import { useOptimisticRow } from "@/components/shared/optimistic-list";
import { gqlAction } from "@/lib/graphql-client";
import { isValidSchedule } from "@/lib/schedule";
import type { BackupDTO } from "@/lib/data/backups/schedules";
import type { DestinationOption } from "@/lib/data/destinations/dto";
import { Spinner } from "@/components/ui/spinner";

export interface BackupActionProps {
  backup: BackupDTO;
  destinations: DestinationOption[];
  canManage: boolean;
  canRestore: boolean;
  canTestDestinations: boolean;
}

export function useBackupActions({
  backup,
  destinations,
  canManage,
  canRestore,
  canTestDestinations,
}: BackupActionProps): {
  isRunning: boolean;
  toggle: (enabled: boolean) => void;
  pending: boolean;
  menu: React.ReactNode;
  dialogs: React.ReactNode;
} {
  const t = useTranslations("backups");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const { hide, restore } = useOptimisticRow(backup.id);
  const [restoreOpen, setRestoreOpen] = React.useState(false);
  const edit = useDialogTarget<true>();

  const isApp = backup.targetKind === "app";
  const targetName = isApp ? backup.serviceName : backup.databaseName;
  const targetId = isApp ? backup.appId : backup.databaseId;

  const [running, setRunning] = React.useState(false);
  const isRunning = running || backup.lastStatus === "running";

  function run() {
    setRunning(true);
    void gqlAction(`mutation($id: ID!) { runBackupSchedule(id: $id) }`, {
      id: backup.id,
    }).then((res) => {
      setRunning(false);
      if (res.ok) toast.success(t("now.finished"));
      else toast.error(res.error);
      router.refresh();
    });
  }

  function toggle(enabled: boolean) {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($id: ID!, $enabled: Boolean!) { setBackupScheduleEnabled(id: $id, enabled: $enabled) }`,
        { id: backup.id, enabled },
      );
      if (!res.ok) toast.error(res.error);
      else router.refresh();
    });
  }

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t("actions.menu")}>
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <SimpleTooltip
          content={
            !canManage
              ? t("denied.run")
              : isRunning
                ? t("actions.alreadyRunning")
                : t("actions.runNowTip")
          }
          side="left"
        >
          <DropdownMenuItem
            onSelect={run}
            disabled={pending || isRunning || !canManage}
          >
            <Play className="size-4" />
            {t("actions.runNow")}
          </DropdownMenuItem>
        </SimpleTooltip>
        <SimpleTooltip
          content={
            canManage ? t("schedule.editBackupTip") : t("denied.editSchedule")
          }
          side="left"
        >
          <DropdownMenuItem
            disabled={!canManage}
            onSelect={() => edit.show(true)}
          >
            <Pencil className="size-4" />
            {t("actions.edit")}
          </DropdownMenuItem>
        </SimpleTooltip>
        <SimpleTooltip
          content={canRestore ? t("schedule.restoreTip") : t("denied.restore")}
          side="left"
        >
          <DropdownMenuItem
            disabled={!canRestore}
            onSelect={() => setRestoreOpen(true)}
          >
            <RotateCcw className="size-4" />
            {t("actions.restore")}
          </DropdownMenuItem>
        </SimpleTooltip>
        <DropdownMenuSeparator />
        <SimpleTooltip
          content={
            canManage
              ? t("schedule.deleteBackupTip")
              : t("denied.deleteSchedule")
          }
          side="left"
        >
          <DropdownMenuItem
            variant="destructive"
            disabled={!canManage}
            onSelect={() => setConfirmOpen(true)}
          >
            <Trash2 className="size-4" />
            {t("actions.delete")}
          </DropdownMenuItem>
        </SimpleTooltip>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const dialogs = (
    <>
      <ConfirmAction
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("schedule.deleteTitle")}
        description={t("schedule.deleteNotDeleted", { name: backup.name })}
        confirmLabel={t("schedule.deleteConfirm")}
        successMessage={t("schedule.deleted")}
        optimistic
        onConfirm={async () => {
          hide();
          const res = await gqlAction(
            `mutation($id: ID!) { deleteBackupSchedule(id: $id) }`,
            { id: backup.id },
          );
          if (!res.ok) restore();
          router.refresh();
          return res;
        }}
      />
      {targetId && (
        <RestoreRunsDialog
          open={restoreOpen}
          onOpenChange={setRestoreOpen}
          targetKind={backup.targetKind}
          targetId={targetId}
          targetName={targetName ?? backup.name}
        />
      )}
      <EditBackupDialog
        key={edit.key}
        backup={backup}
        destinations={destinations}
        canTestDestinations={canTestDestinations}
        open={edit.open}
        onOpenChange={edit.onOpenChange}
      />
    </>
  );

  return { isRunning, toggle, pending, menu, dialogs };
}

function EditBackupDialog({
  backup,
  destinations,
  canTestDestinations,
  open,
  onOpenChange,
}: {
  backup: BackupDTO;
  destinations: DestinationOption[];
  canTestDestinations: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("backups");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [name, setName] = React.useState(backup.name);
  const [destinationId, setDestinationId] = React.useState(
    backup.destinationId,
  );
  const [schedule, setSchedule] = React.useState(backup.schedule);
  const [timezone, setTimezone] = React.useState(backup.timezone || "UTC");
  const [retention, setRetention] = React.useState(backup.retentionCount);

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
          id: backup.id,
          input: {
            name,
            destinationId,
            schedule,
            timezone,
            retentionCount: retention,
          },
        },
      );
      if (res.ok) toast.success(t("schedule.updated"));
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
          <DialogTitle>{t("schedule.editTitle")}</DialogTitle>
          <DialogDescription>
            {t("schedule.editDescription", { kind: backup.targetKind })}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <div className="grid gap-4">
            <div className="space-y-2">
              <Label htmlFor="edit-backup-name">{t("fields.name")}</Label>
              <Input
                id="edit-backup-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <FieldLabel
                htmlFor="edit-backup-destination"
                info={t("fields.destinationInfo.kept")}
                docs="backups.destinations"
              >
                {t("fields.destination")}
              </FieldLabel>
              <DestinationCombobox
                id="edit-backup-destination"
                destinations={destinations}
                value={destinationId}
                onChange={setDestinationId}
                sameDiskServerId={backup.targetServerId}
                sameDiskNoun={backup.targetKind === "app" ? "app" : "database"}
                canProbe={canTestDestinations}
              />
            </div>
            <BackupScheduleFields
              idPrefix="edit-backup"
              schedule={schedule}
              onScheduleChange={setSchedule}
              timezone={timezone}
              onTimezoneChange={setTimezone}
              retention={retention}
              onRetentionChange={setRetention}
            />
          </div>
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
                !name.trim() ||
                !destinationId ||
                !isValidSchedule(schedule)
              }
            >
              {pending ? (
                <Spinner className="size-4" />
              ) : (
                t("schedule.saveChanges")
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
