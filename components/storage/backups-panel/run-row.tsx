"use client";

import * as React from "react";

import { useTranslations } from "next-intl";
import { TableCell, TableRow } from "@/components/ui/table";
import { Bone } from "@/components/ui/skeleton";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { StatusDot, statusLabel } from "@/components/shared/status-badge";
import { DocsLink } from "@/components/ui/docs-link";
import type { BackupRun } from "@/lib/types/backup";
import { heldParts } from "@/lib/backups/backup-hold";
import type { BackupTarget } from "./target";
import { RunMenu } from "./run-menu";
import {
  CancelRunDialog,
  DeleteRunDialog,
  RestoreRunDialog,
} from "./run-dialogs";
import { ReaderTime } from "@/components/shared/reader-time";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";
import { Pulse } from "@/components/motion/pulse";

export function PendingRunRow({
  destinationName,
  canRestore,
}: {
  destinationName: string;
  canRestore: boolean;
}) {
  const t = useTranslations("backups");
  return (
    <Pulse>
      <TableRow aria-busy className="select-none">
        <TableCell>
          <div className="flex items-center gap-2">
            <Spinner className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-sm font-medium">
              {t("lastStatus.running")}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("run.justNow", { destination: destinationName })}
          </p>
        </TableCell>
        <TableCell className="text-right text-muted-foreground">-</TableCell>
        <TableCell className="w-px text-right">
          <RunMenu href={null} running ok={false} canRestore={canRestore} />
        </TableCell>
      </TableRow>
    </Pulse>
  );
}

/** A restore point still loading: a finished run's two lines, size and menu. */
export function RunRowSkeleton() {
  const t = useTranslations("backups.skeleton");
  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-2">
          <Bone box className="rounded-full">
            <StatusDot status="success" />
          </Bone>
          <span className="text-sm font-medium">
            <Bone>{t("ago")}</Bone>
          </span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          <Bone>{t("runLine")}</Bone>
        </p>
      </TableCell>
      <TableCell className="text-right text-muted-foreground">
        <Bone>{t("size")}</Bone>
      </TableCell>
      <TableCell className="w-px text-right">
        <Bone box className="ml-auto">
          <RunMenu href={null} running={false} ok={false} canRestore={false} />
        </Bone>
      </TableCell>
    </TableRow>
  );
}

export function RunRow({
  run,
  target,
  destinationName,
  canRestore,
  canDelete,
  canManage,
}: {
  run: BackupRun;
  target: BackupTarget;
  destinationName: string;
  canRestore: boolean;
  canDelete: boolean;
  canManage: boolean;
}) {
  const t = useTranslations("backups");
  const ts = useTranslations("shared.status");
  const f = useFormats();
  const [restoreOpen, setRestoreOpen] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const ok = run.status === "success";
  const running = run.status === "running";
  const held = heldParts(run.heldMs);

  return (
    <TableRow>
      <TableCell>
        <div className="flex items-center gap-2">
          {running ? (
            <Spinner className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <StatusDot status={run.status} />
          )}
          <span className="text-sm font-medium" suppressHydrationWarning>
            {running ? t("lastStatus.running") : f.timeAgo(run.startedAt)}
          </span>
          {!running && !ok && (
            <span className="text-xs text-muted-foreground capitalize">
              {statusLabel(run.status, ts)}
            </span>
          )}
          {run.status === "failed" && (
            <DocsLink
              topic="troubleshooting.backups"
              label={t("run.whatToDo")}
              className="text-xs"
            />
          )}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          <ReaderTime>{f.dateTime(run.startedAt)}</ReaderTime> ·{" "}
          {destinationName}
          {ok && held && <span> · {t("run.held", held)}</span>}
          {ok && !run.sha256 && (
            <SimpleTooltip content={t("run.notChecksummedTip")}>
              <span> · {t("run.notChecksummed")}</span>
            </SimpleTooltip>
          )}
        </p>
        {run.error && (
          <SimpleTooltip content={run.error}>
            <p className="mt-1 line-clamp-2 min-w-64 text-xs whitespace-normal text-destructive">
              {run.error}
            </p>
          </SimpleTooltip>
        )}
      </TableCell>
      <TableCell className="text-right text-muted-foreground">
        {ok ? f.bytes(run.sizeBytes) : "-"}
      </TableCell>
      <TableCell className="w-px text-right">
        <RunMenu
          href={`/api/backups/${run.id}/download`}
          running={running}
          ok={ok}
          canRestore={canRestore}
          canDelete={canDelete}
          canManage={canManage}
          onRestore={() => setRestoreOpen(true)}
          onDelete={() => setDeleteOpen(true)}
          onCancel={() => setCancelOpen(true)}
        />
        <CancelRunDialog
          runId={run.id}
          open={cancelOpen}
          onOpenChange={setCancelOpen}
        />
        <RestoreRunDialog
          run={run}
          target={target}
          open={restoreOpen}
          onOpenChange={setRestoreOpen}
        />
        <DeleteRunDialog
          run={run}
          target={target}
          destinationName={destinationName}
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
        />
      </TableCell>
    </TableRow>
  );
}
