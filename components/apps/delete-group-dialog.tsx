"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DeleteAppsOption } from "@/components/apps/delete-apps-option";
import { gqlAction } from "@/lib/graphql-client";

const DELETE_GROUP = {
  folder: `mutation($id: ID!, $deleteApps: Boolean) { deleteFolder(id: $id, deleteApps: $deleteApps) }`,
  project: `mutation($id: ID!, $deleteApps: Boolean) { deleteProject(id: $id, deleteApps: $deleteApps) }`,
};

export function DeleteGroupDialog({
  kind,
  id,
  name,
  appCount,
  canDeleteApps,
  open,
  onOpenChange,
  onDeleted,
  onRestored,
}: {
  kind: "folder" | "project";
  id: string;
  name: string;
  appCount: number;
  canDeleteApps: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
  onRestored?: () => void;
}) {
  const t = useTranslations(
    kind === "folder" ? "overview.folderCard" : "overview.projectCard",
  );
  const tk = useTranslations("overview.card");
  const router = useRouter();
  const [deleteApps, setDeleteApps] = React.useState(false);

  return (
    <ConfirmAction
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setDeleteApps(false);
      }}
      title={t("deleteTitle")}
      description={t.rich(deleteApps ? "deleteWithApps" : "deleteKeepApps", {
        name,
        strong: (c) => <strong>{c}</strong>,
      })}
      consequence={deleteApps ? tk("deleteConsequence") : undefined}
      confirmLabel={t("deleteConfirm")}
      successMessage={t("deleted")}
      optimistic
      extra={
        appCount > 0 && canDeleteApps ? (
          <DeleteAppsOption
            checked={deleteApps}
            onChange={setDeleteApps}
            count={appCount}
          />
        ) : undefined
      }
      onConfirm={async () => {
        onDeleted?.();
        const res = await gqlAction(DELETE_GROUP[kind], { id, deleteApps });
        if (!res.ok) onRestored?.();
        router.refresh();
        return res;
      }}
    />
  );
}
