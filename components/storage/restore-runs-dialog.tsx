"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { RotateCcw } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SortableHead, useTableSort } from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { StatusDot, statusLabel } from "@/components/shared/status-badge";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gql, gqlAction } from "@/lib/graphql-client";
import { DocsLink } from "@/components/ui/docs-link";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

type BackupRunLite = {
  id: string;
  status: "running" | "success" | "failed";
  sizeBytes: number;
  startedAt: string;
  error: string | null;
  verified: boolean;
};

const RUN_SORT = {
  when: (r: BackupRunLite) => Date.parse(r.startedAt),
  size: (r: BackupRunLite) => r.sizeBytes,
  status: (r: BackupRunLite) => r.status,
};

export function RestoreRunsDialog({
  open,
  onOpenChange,
  targetKind,
  targetId,
  targetName,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  targetKind: "database" | "app";
  targetId: string;
  targetName: string;
}) {
  const t = useTranslations("backups");
  const router = useRouter();
  const [runs, setRuns] = React.useState<BackupRunLite[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const arg = targetKind === "app" ? "appId" : "databaseId";
    gql<{ backupRuns: BackupRunLite[] }>(
      `query($id: ID) {
        backupRuns(${arg}: $id) {
          id status sizeBytes startedAt error verified
        }
      }`,
      { id: targetId },
      controller.signal,
    )
      .then((d) => setRuns(d.backupRuns))
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : t("restore.loadFailed"));
      });
    return () => controller.abort();
  }, [open, targetKind, targetId, t]);

  const handleOpenChange = (v: boolean) => {
    if (!v) {
      setRuns(null);
      setError(null);
    }
    onOpenChange(v);
  };

  const successfulRuns = (runs ?? []).filter((r) => r.status === "success");
  const sorted = useTableSort(successfulRuns, RUN_SORT);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("restore.title", { name: targetName })}</DialogTitle>
          <DialogDescription>
            {t.rich("restore.pickDescription", {
              kind: targetKind,
              strong: (c) => <strong>{c}</strong>,
            })}{" "}
            <DocsLink topic="backups.restore" />
          </DialogDescription>
        </DialogHeader>

        {runs === null && !error ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Spinner className="size-4" />
            {t("restore.loading")}
          </div>
        ) : error ? (
          <p className="py-6 text-sm text-destructive">{error}</p>
        ) : successfulRuns.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            {t("restore.none")}
          </p>
        ) : (
          <div className="max-h-80 overflow-y-auto rounded-xl border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead
                    column="when"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    {t("columns.when")}
                  </SortableHead>
                  <SortableHead
                    column="size"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    {t("columns.size")}
                  </SortableHead>
                  <SortableHead
                    column="status"
                    sort={sorted.sort}
                    onSort={sorted.toggle}
                  >
                    {t("columns.status")}
                  </SortableHead>
                  <TableHead className="text-right" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.rows.map((run) => (
                  <RestoreRunRow
                    key={run.id}
                    run={run}
                    targetKind={targetKind}
                    targetName={targetName}
                    onRestored={() => {
                      onOpenChange(false);
                      router.refresh();
                    }}
                  />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RestoreRunRow({
  run,
  targetKind,
  targetName,
  onRestored,
}: {
  run: BackupRunLite;
  targetKind: "database" | "app";
  targetName: string;
  onRestored: () => void;
}) {
  const t = useTranslations("backups");
  const ts = useTranslations("shared.status");
  const f = useFormats();
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  return (
    <TableRow>
      <TableCell className="text-sm">{f.timeAgo(run.startedAt)}</TableCell>
      <TableCell className="text-muted-foreground">
        {f.bytes(run.sizeBytes)}
      </TableCell>
      <TableCell>
        <span className="flex items-center gap-1.5 text-xs capitalize">
          <StatusDot status={run.status} />
          {statusLabel(run.status, ts)}
        </span>
        {!run.verified && (
          <SimpleTooltip content={t("run.notChecksummedTip")}>
            <span className="mt-1 block text-[10px] text-muted-foreground">
              {t("run.notChecksummedShort")}
            </span>
          </SimpleTooltip>
        )}
      </TableCell>
      <TableCell className="text-right">
        <SimpleTooltip content={t("actions.restoreTip")}>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setConfirmOpen(true)}
          >
            <RotateCcw className="size-4" />
            {t("actions.restore")}
          </Button>
        </SimpleTooltip>
        <ConfirmAction
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title={t("run.restoreTitle")}
          confirmLabel={t("actions.restore")}
          successMessage={t("run.restoreStarted")}
          confirmText={targetName}
          description={t.rich("run.restoreDescription", {
            name: targetName,
            when: f.timeAgo(run.startedAt),
            strong: (c) => <strong>{c}</strong>,
          })}
          consequence={t("run.offlineConsequence", { kind: targetKind })}
          onConfirm={async () => {
            const res = await gqlAction(
              `mutation($runId: ID!) { restoreBackup(runId: $runId) }`,
              { runId: run.id },
            );
            if (res.ok) onRestored();
            return res;
          }}
        />
      </TableCell>
    </TableRow>
  );
}
