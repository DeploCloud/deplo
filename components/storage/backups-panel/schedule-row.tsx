"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { MoreHorizontal, Pencil, Play, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TableCell, TableRow } from "@/components/ui/table";
import { Switch } from "@/components/ui/switch";
import { Bone } from "@/components/ui/skeleton";
import { StatusDot } from "@/components/shared/status-badge";
import { useDialogTarget } from "@/components/shared/use-dialog-target";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { ScheduleLabel } from "@/components/shared/schedule-picker";
import { useOptimisticRow } from "@/components/shared/optimistic-list";
import { gqlAction } from "@/lib/graphql-client";
import type { BackupDTO } from "@/lib/data/backups/schedules";
import type { BackupTarget, Destination } from "./target";
import { MenuAction } from "./menu-action";
import { EditScheduleDialog } from "./edit-schedule-dialog";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

export function ScheduleRowSkeleton() {
  const t = useTranslations("backups");
  return (
    <TableRow>
      <TableCell className="font-medium">
        <Bone>{t("skeleton.name")}</Bone>
      </TableCell>
      <TableCell className="text-muted-foreground">
        <Bone>{t("skeleton.destination")}</Bone>
      </TableCell>
      <TableCell>
        <Bone className="text-xs">{t("skeleton.schedule")}</Bone>
      </TableCell>
      <TableCell className="text-muted-foreground">
        <Bone>{t("skeleton.retention")}</Bone>
      </TableCell>
      <TableCell>
        <span className="flex items-center gap-1.5 text-xs">
          <Bone box className="rounded-full">
            <StatusDot status="success" />
          </Bone>
          <Bone>{t("skeleton.ago")}</Bone>
        </span>
      </TableCell>
      <TableCell>
        <Bone box className="rounded-full">
          <Switch checked={false} disabled />
        </Bone>
      </TableCell>
      <TableCell className="text-right">
        <Button
          variant="ghost"
          size="icon-sm"
          disabled
          aria-label={t("schedule.menu")}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </TableCell>
    </TableRow>
  );
}

export function ScheduleRow({
  schedule,
  target,
  destinations,
  canManage,
  canTestDestinations,
  onStart,
}: {
  schedule: BackupDTO;
  target: BackupTarget;
  destinations: Destination[];
  canManage: boolean;
  canTestDestinations: boolean;
  onStart: (destinationId: string, run: () => Promise<unknown>) => void;
}) {
  const t = useTranslations("backups");
  const f = useFormats();
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const { hide, restore } = useOptimisticRow(schedule.id);
  const edit = useDialogTarget<true>();
  const [running, setRunning] = React.useState(false);
  const isRunning = running || schedule.lastStatus === "running";

  function run() {
    setRunning(true);
    onStart(schedule.destinationId, () =>
      gqlAction(`mutation($id: ID!) { runBackupSchedule(id: $id) }`, {
        id: schedule.id,
      }).then((res) => {
        setRunning(false);
        if (res.ok) toast.success(t("now.finished"));
        else toast.error(res.error);
        router.refresh();
      }),
    );
  }

  function toggle(enabled: boolean) {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($id: ID!, $enabled: Boolean!) { setBackupScheduleEnabled(id: $id, enabled: $enabled) }`,
        { id: schedule.id, enabled },
      );
      if (!res.ok) toast.error(res.error);
      else router.refresh();
    });
  }

  return (
    <TableRow>
      <TableCell className="font-medium">{schedule.name}</TableCell>
      <TableCell className="text-muted-foreground">
        {schedule.destinationName}
      </TableCell>
      <TableCell>
        <ScheduleLabel cron={schedule.schedule} timezone={schedule.timezone} />
      </TableCell>
      <TableCell className="text-muted-foreground">
        {t("schedule.retention", { count: schedule.retentionCount })}
      </TableCell>
      <TableCell>
        {isRunning ? (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Spinner className="size-3.5" />
            {t("lastStatus.running")}
          </span>
        ) : schedule.lastStatus === "never" ? (
          <span className="text-xs text-muted-foreground">
            {t("lastStatus.never")}
          </span>
        ) : (
          <span
            className="flex items-center gap-1.5 text-xs"
            suppressHydrationWarning
          >
            <StatusDot status={schedule.lastStatus} />
            {schedule.lastRunAt ? f.timeAgo(schedule.lastRunAt) : ""}
          </span>
        )}
      </TableCell>
      <TableCell>
        <Switch
          checked={schedule.enabled}
          onCheckedChange={toggle}
          disabled={pending || !canManage}
        />
      </TableCell>
      <TableCell className="text-right">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("schedule.menu")}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <MenuAction
              disabled={pending || isRunning || !canManage}
              tooltip={
                !canManage
                  ? t("denied.run")
                  : isRunning
                    ? t("actions.alreadyRunning")
                    : t("actions.runNowTip")
              }
            >
              <DropdownMenuItem
                onSelect={run}
                disabled={pending || isRunning || !canManage}
              >
                <Play className="size-4" />
                {t("actions.runNow")}
              </DropdownMenuItem>
            </MenuAction>
            <MenuAction
              disabled={!canManage}
              tooltip={
                canManage ? t("schedule.editTip") : t("denied.editSchedule")
              }
            >
              <DropdownMenuItem
                disabled={!canManage}
                onSelect={() => edit.show(true)}
              >
                <Pencil className="size-4" />
                {t("actions.edit")}
              </DropdownMenuItem>
            </MenuAction>
            <DropdownMenuSeparator />
            <MenuAction
              disabled={!canManage}
              tooltip={
                canManage ? t("schedule.deleteTip") : t("denied.deleteSchedule")
              }
            >
              <DropdownMenuItem
                variant="destructive"
                disabled={!canManage}
                onSelect={() => setConfirmOpen(true)}
              >
                <Trash2 className="size-4" />
                {t("actions.delete")}
              </DropdownMenuItem>
            </MenuAction>
          </DropdownMenuContent>
        </DropdownMenu>
        <EditScheduleDialog
          key={edit.key}
          schedule={schedule}
          target={target}
          destinations={destinations}
          canTestDestinations={canTestDestinations}
          open={edit.open}
          onOpenChange={edit.onOpenChange}
        />
        <ConfirmAction
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={t("schedule.deleteTitle")}
          description={t("schedule.deleteKept", { name: schedule.name })}
          confirmLabel={t("schedule.deleteConfirm")}
          successMessage={t("schedule.deleted")}
          optimistic
          onConfirm={async () => {
            hide();
            const res = await gqlAction(
              `mutation($id: ID!) { deleteBackupSchedule(id: $id) }`,
              { id: schedule.id },
            );
            if (!res.ok) restore();
            router.refresh();
            return res;
          }}
        />
      </TableCell>
    </TableRow>
  );
}
