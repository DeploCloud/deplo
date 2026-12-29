"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { DeleteWithArtifacts } from "@/components/shared/delete-with-artifacts";
import { useTeamGoes, useTeamGoesText } from "@/components/apps/team-goes";
import { gqlAction } from "@/lib/graphql-client";

export function DeleteAppDialog({
  trigger,
  open: controlledOpen,
  onOpenChange,
  appId,
  name,
  onDeleted,
}: {
  trigger?: React.ReactNode;
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
  appId: string;
  name: string;
  onDeleted: () => void;
}) {
  const t = useTranslations("overview.appCard");
  const [internalOpen, setInternalOpen] = React.useState(false);
  const open = controlledOpen ?? internalOpen;
  const teamGoes = useTeamGoes(open, { appIds: [appId] });
  const teamGoesText = useTeamGoesText();
  return (
    <DeleteWithArtifacts
      trigger={trigger}
      open={open}
      onOpenChange={(v) => {
        setInternalOpen(v);
        onOpenChange?.(v);
      }}
      targetName={name}
      title={t("deleteTitle")}
      description={t.rich("deleteBody", {
        name,
        strong: (c) => <strong>{c}</strong>,
      })}
      consequence={
        teamGoes
          ? `${t("deleteConsequence")} ${teamGoesText(false)}`
          : t("deleteConsequence")
      }
      confirmLabel={t("deleteConfirm")}
      successMessage={t("deleted")}
      deleteMutation={() =>
        gqlAction(
          `mutation($id: ID!, $deleteEmptyTeam: Boolean) { deleteApp(id: $id, deleteEmptyTeam: $deleteEmptyTeam) }`,
          { id: appId, deleteEmptyTeam: teamGoes },
        )
      }
      onDeleted={onDeleted}
    />
  );
}
