"use client";

import * as React from "react";

import { useTranslations } from "next-intl";
import { TableCell, TableRow } from "@/components/ui/table";
import { Switch } from "@/components/ui/switch";
import { StatusDot } from "@/components/shared/status-badge";
import { LivePulse } from "@/components/layout/team-pulse";
import { ScheduleLabel } from "@/components/shared/schedule-picker";
import { BackupTarget } from "@/components/storage/backup-target";
import { selectableProps } from "@/components/shared/card-selection";
import {
  useBackupActions,
  type BackupActionProps,
} from "@/components/storage/backup-actions";
import { cn } from "@/lib/utils";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

export function BackupRow({
  backup,
  destinations,
  canManage,
  canRestore,
  canTestDestinations,
  selected,
  onSelect,
}: BackupActionProps & {
  selected: boolean;
  onSelect: (
    id: string,
    e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean },
  ) => boolean;
}) {
  const t = useTranslations("backups");
  const f = useFormats();
  const { toggle, pending, menu, dialogs } = useBackupActions({
    backup,
    destinations,
    canManage,
    canRestore,
    canTestDestinations,
  });

  return (
    <TableRow
      {...selectableProps(backup.id, (e) => onSelect(backup.id, e))}
      className={cn(
        selected && "bg-primary-wash-strong hover:bg-primary-wash-strong",
      )}
    >
      <LivePulse kind="backup" />
      <TableCell className="font-medium">{backup.name}</TableCell>
      <TableCell className="text-muted-foreground">
        <BackupTarget backup={backup} size={18} />
      </TableCell>
      <TableCell className="text-muted-foreground">
        {backup.destinationName}
      </TableCell>
      <TableCell>
        <ScheduleLabel cron={backup.schedule} timezone={backup.timezone} />
      </TableCell>
      <TableCell className="text-muted-foreground">
        {t("schedule.retention", { count: backup.retentionCount })}
      </TableCell>
      <TableCell>
        {backup.lastStatus === "never" ? (
          <span className="text-xs text-muted-foreground">
            {t("lastStatus.never")}
          </span>
        ) : backup.lastStatus === "running" ? (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Spinner className="size-3.5" />
            {t("lastStatus.running")}
          </span>
        ) : (
          <span
            className="flex items-center gap-1.5 text-xs"
            suppressHydrationWarning
          >
            <StatusDot status={backup.lastStatus} />
            {backup.lastRunAt ? f.timeAgo(backup.lastRunAt) : ""}
          </span>
        )}
      </TableCell>
      <TableCell>
        <Switch
          checked={backup.enabled}
          onCheckedChange={toggle}
          disabled={pending || !canManage}
        />
      </TableCell>
      <TableCell className="text-right">
        {menu}
        {dialogs}
      </TableCell>
    </TableRow>
  );
}
