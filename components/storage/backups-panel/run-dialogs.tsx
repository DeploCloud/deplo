"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DocsLink } from "@/components/ui/docs-link";
import { useOptimisticRow } from "@/components/shared/optimistic-list";
import { gqlAction } from "@/lib/graphql-client";
import type { BackupRun } from "@/lib/types/backup";
import type { BackupTarget } from "./target";
import { useFormats } from "@/lib/i18n/format";

export function CancelRunDialog({
  runId,
  open,
  onOpenChange,
}: {
  runId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("backups.run");
  const router = useRouter();
  return (
    <ConfirmAction
      open={open}
      onOpenChange={onOpenChange}
      title={t("cancelTitle")}
      confirmLabel={t("cancelConfirm")}
      successMessage={t("canceled")}
      description={t("cancelDescription")}
      onConfirm={async () => {
        const res = await gqlAction(
          `mutation($runId: ID!) { cancelBackupRun(runId: $runId) }`,
          { runId },
        );
        if (res.ok) router.refresh();
        return res;
      }}
    />
  );
}

export function RestoreRunDialog({
  run,
  target,
  open,
  onOpenChange,
}: {
  run: BackupRun;
  target: BackupTarget;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("backups");
  const f = useFormats();
  const router = useRouter();
  return (
    <ConfirmAction
      open={open}
      onOpenChange={onOpenChange}
      title={t("run.restoreTitle")}
      confirmLabel={t("actions.restore")}
      successMessage={t("run.restoreStarted")}
      confirmText={target.name}
      description={
        <>
          {t.rich("run.restoreDescription", {
            name: target.name,
            when: f.timeAgo(run.startedAt),
            strong: (c) => <strong>{c}</strong>,
          })}{" "}
          <DocsLink topic="backups.restore" />
        </>
      }
      consequence={t("run.restoreConsequence", { kind: target.kind })}
      onConfirm={async () => {
        const res = await gqlAction(
          `mutation($runId: ID!) { restoreBackup(runId: $runId) }`,
          { runId: run.id },
        );
        if (res.ok) router.refresh();
        return res;
      }}
    />
  );
}

export function DeleteRunDialog({
  run,
  target,
  destinationName,
  open,
  onOpenChange,
}: {
  run: BackupRun;
  target: BackupTarget;
  destinationName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("backups.run");
  const f = useFormats();
  const router = useRouter();
  const { hide, restore } = useOptimisticRow(run.id);
  const ok = run.status === "success";
  return (
    <ConfirmAction
      open={open}
      onOpenChange={onOpenChange}
      title={t("deleteTitle")}
      confirmLabel={t("deleteConfirm")}
      successMessage={t("deleted")}
      description={
        ok
          ? t.rich("deleteDescription", {
              size: f.bytes(run.sizeBytes),
              when: f.timeAgo(run.startedAt),
              destination: destinationName,
              strong: (c) => <strong>{c}</strong>,
            })
          : t("deleteFailedDescription")
      }
      consequence={
        ok ? t("deleteConsequence", { name: target.name }) : undefined
      }
      optimistic
      onConfirm={async () => {
        hide();
        const res = await gqlAction(
          `mutation($runId: ID!) { deleteBackupRun(runId: $runId) }`,
          { runId: run.id },
        );
        if (!res.ok) restore();
        router.refresh();
        return res;
      }}
    />
  );
}
