"use client";

import * as React from "react";
import { Cloud, Server } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { StatusDot } from "@/components/shared/status-badge";
import { LivePulse } from "@/components/layout/team-pulse";
import { ScheduleLabel } from "@/components/shared/schedule-picker";
import {
  useBackupActions,
  type BackupActionProps,
} from "@/components/storage/backup-actions";
import { BackupTarget, targetHref } from "@/components/storage/backup-target";
import { OverlayLink } from "@/components/shared/overlay-link";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

export function BackupCard({
  backup,
  destinations,
  canManage,
  canRestore,
  canTestDestinations,
}: BackupActionProps) {
  const t = useTranslations("backups");
  const f = useFormats();
  const { isRunning, toggle, pending, menu, dialogs } = useBackupActions({
    backup,
    destinations,
    canManage,
    canRestore,
    canTestDestinations,
  });

  const href = targetHref(backup);
  const onAServer =
    destinations.find((d) => d.id === backup.destinationId)?.kind === "server";
  const DestinationIcon = onAServer ? Server : Cloud;

  return (
    <>
      <Card className="group relative flex flex-col gap-4 p-5 transition-colors hover:border-foreground/20">
        <LivePulse kind="backup" />
        {href && <OverlayLink href={href} label={backup.name} />}
        <div className="pointer-events-none relative z-[1] flex flex-1 flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{backup.name}</p>
              <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <BackupTarget backup={backup} size={18} linked={false} />
                <span className="shrink-0 text-muted-foreground/40">·</span>
                <span className="shrink-0">
                  {t("card.targetKind", { kind: backup.targetKind })}
                </span>
              </div>
            </div>
            <div
              data-card-actions
              className="pointer-events-auto relative z-10 flex shrink-0 items-center gap-2"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <SimpleTooltip
                content={
                  backup.enabled ? t("card.enabled") : t("card.disabled")
                }
              >
                <span>
                  <Switch
                    checked={backup.enabled}
                    onCheckedChange={toggle}
                    disabled={pending || !canManage}
                    aria-label={
                      backup.enabled ? t("card.enabled") : t("card.disabled")
                    }
                  />
                </span>
              </SimpleTooltip>
              {menu}
            </div>
          </div>

          <div className="space-y-1.5 rounded-xl border border-border bg-surface p-3 text-xs">
            {isRunning ? (
              <p className="flex items-center gap-1.5 text-muted-foreground">
                <Spinner className="size-3.5" />
                {t("card.runningNow")}
              </p>
            ) : backup.lastStatus === "never" ? (
              <p className="text-muted-foreground">{t("lastStatus.never")}</p>
            ) : (
              <p className="flex items-center gap-1.5">
                <StatusDot status={backup.lastStatus} />
                <span suppressHydrationWarning>
                  {t(`lastStatus.${backup.lastStatus}`)}
                  {backup.lastRunAt ? ` ${f.timeAgo(backup.lastRunAt)}` : ""}
                </span>
                {backup.lastStatus === "success" &&
                  backup.lastSizeBytes !== null && (
                    <>
                      <span className="text-muted-foreground/40">·</span>
                      <span className="text-muted-foreground">
                        {f.bytes(backup.lastSizeBytes)}
                      </span>
                    </>
                  )}
              </p>
            )}
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <DestinationIcon className="size-3.5 shrink-0" />
              <span className="min-w-0 truncate">{backup.destinationName}</span>
              <span className="text-muted-foreground/40">·</span>
              <span className="shrink-0">
                {t("card.keeps", { count: backup.retentionCount })}
              </span>
            </p>
          </div>

          <div className="mt-auto text-xs text-muted-foreground">
            <ScheduleLabel cron={backup.schedule} timezone={backup.timezone} />
          </div>
        </div>
      </Card>
      {dialogs}
    </>
  );
}
