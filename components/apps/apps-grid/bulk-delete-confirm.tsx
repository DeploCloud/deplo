"use client";

import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DeleteAppsOption } from "@/components/apps/delete-apps-option";
import { useTeamGoesText } from "@/components/apps/team-goes";
import type { ActionResult } from "@/lib/result";

type BulkWords = ReturnType<typeof useTranslations<"overview.bulkDelete">>;

function describeDelete(
  t: BulkWords,
  appCount: number,
  folderCount: number,
  projectCount: number,
  deleteApps: boolean,
): string {
  const parts: string[] = [];
  if (appCount) parts.push(t("apps", { count: appCount }));
  if (folderCount)
    parts.push(
      t(deleteApps ? "foldersWithApps" : "foldersKeepApps", {
        count: folderCount,
      }),
    );
  if (projectCount)
    parts.push(
      t(deleteApps ? "projectsWithApps" : "projectsKeepApps", {
        count: projectCount,
      }),
    );
  parts.push(t("final"));
  return parts.join(" ");
}

export function BulkDeleteConfirm({
  open,
  onOpenChange,
  selectionCount,
  appCount,
  folderCount,
  projectCount,
  deleteApps,
  onDeleteAppsChange,
  hasNestedApps,
  teamGoes,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectionCount: number;
  appCount: number;
  folderCount: number;
  projectCount: number;
  deleteApps: boolean;
  onDeleteAppsChange: (value: boolean) => void;
  hasNestedApps: boolean;
  teamGoes: boolean;
  onConfirm: () => Promise<ActionResult<unknown>>;
}) {
  const t = useTranslations("overview.bulkDelete");
  const teamGoesText = useTeamGoesText();
  return (
    <ConfirmAction
      open={open}
      onOpenChange={onOpenChange}
      title={t("title", { count: selectionCount })}
      description={describeDelete(
        t,
        appCount,
        folderCount,
        projectCount,
        deleteApps,
      )}
      consequence={
        teamGoes
          ? teamGoesText(selectionCount > 1 || appCount === 0)
          : undefined
      }
      confirmLabel={t("confirm")}
      successMessage={t("deleted")}
      optimistic
      extra={
        hasNestedApps ? (
          <DeleteAppsOption
            checked={deleteApps}
            onChange={onDeleteAppsChange}
          />
        ) : undefined
      }
      onConfirm={onConfirm}
    />
  );
}
