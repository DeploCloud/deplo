"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { ArrowLeftRight, Trash2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  FeatureRow,
  RowsCard,
} from "@/components/apps/settings/settings-shared";
import { DeleteWithArtifacts } from "@/components/shared/delete-with-artifacts";
import { TransferTeamDialog } from "@/components/apps/settings/transfer-team-dialog";
import { gqlAction } from "@/lib/graphql-client";
import { CapabilityTip, useAppCan } from "@/components/apps/app-capabilities";

export function DangerSettings({
  appId,
  name,
}: {
  appId: string;
  name: string;
}) {
  const t = useTranslations("appSettings.danger");
  const ta = useTranslations("app.controls");
  const td = useTranslations("overview.appCard");
  const router = useRouter();
  const canMove = useAppCan("move_apps");
  const canDelete = useAppCan("delete_apps");
  return (
    <RowsCard
      icon={TriangleAlert}
      title={t("title")}
      info={t("info")}
      docs="team.overview"
      danger
    >
      <FeatureRow
        icon={ArrowLeftRight}
        title={ta("transfer")}
        description={t("transferDescription")}
        control={
          canMove ? (
            <TransferTeamDialog
              appId={appId}
              appName={name}
              trigger={
                <Button variant="outline" size="sm">
                  <ArrowLeftRight className="size-4" />
                  {t("transfer")}
                </Button>
              }
            />
          ) : (
            <CapabilityTip cap="move_apps">
              <Button variant="outline" size="sm" disabled>
                <ArrowLeftRight className="size-4" />
                {t("transfer")}
              </Button>
            </CapabilityTip>
          )
        }
      />
      <FeatureRow
        icon={Trash2}
        title={td("deleteConfirm")}
        description={t("deleteDescription")}
        control={
          canDelete ? (
            <DeleteWithArtifacts
              trigger={
                <Button variant="destructive" size="sm">
                  <Trash2 className="size-4" />
                  {td("deleteConfirm")}
                </Button>
              }
              targetName={name}
              title={td("deleteTitle")}
              description={td.rich("deleteBody", {
                name,
                strong: (c) => <strong>{c}</strong>,
              })}
              consequence={td("deleteConsequence")}
              confirmLabel={td("deleteConfirm")}
              successMessage={td("deleted")}
              deleteMutation={() =>
                gqlAction(`mutation($id: ID!) { deleteApp(id: $id) }`, {
                  id: appId,
                })
              }
              onDeleted={() => router.push("/")}
            />
          ) : (
            <CapabilityTip cap="delete_apps">
              <Button variant="destructive" size="sm" disabled>
                <Trash2 className="size-4" />
                {td("deleteConfirm")}
              </Button>
            </CapabilityTip>
          )
        }
      />
    </RowsCard>
  );
}
