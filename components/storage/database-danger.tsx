"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { ArrowLeftRight, Hammer, Trash2 } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DeleteDatabaseDialog } from "@/components/storage/delete-database-dialog";
import { TransferDatabaseDialog } from "@/components/storage/transfer-database-dialog";
import { CapabilityTip, useAppCan } from "@/components/apps/app-capabilities";
import { gqlAction } from "@/lib/graphql-client";
import type { DatabaseDTO } from "@/lib/data/databases/rows";
import { DocsLink } from "@/components/ui/docs-link";

export function DatabaseDanger({ db }: { db: DatabaseDTO }) {
  const t = useTranslations("databases.danger");
  const ta = useTranslations("databases.actions");
  const td = useTranslations("databases.delete");
  const ts = useTranslations("appSettings.danger");
  const canMove = useAppCan("move_databases");
  const canDelete = useAppCan("delete_databases");
  const router = useRouter();
  const [deleteOpen, setDeleteOpen] = React.useState(false);

  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle className="text-base text-destructive">
          {ts("title")}
        </CardTitle>
        <CardDescription>
          {t("description")} <DocsLink topic="databases.lifecycle" />
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 p-4">
          <div className="min-w-56 flex-1 space-y-1">
            <p className="text-sm font-medium">{ta("transfer")}</p>
            <p className="text-sm text-muted-foreground">
              {t("transferDescription")}
            </p>
          </div>
          {canMove ? (
            <TransferDatabaseDialog
              databaseId={db.id}
              databaseName={db.name}
              onTransferred={() => router.push("/storage")}
              trigger={
                <Button variant="outline" size="sm">
                  <ArrowLeftRight className="size-4" />
                  {ts("transfer")}
                </Button>
              }
            />
          ) : (
            <CapabilityTip cap="move_databases">
              <Button variant="outline" size="sm" disabled>
                <ArrowLeftRight className="size-4" />
                {ts("transfer")}
              </Button>
            </CapabilityTip>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 p-4">
          <div className="min-w-56 flex-1 space-y-1">
            <p className="text-sm font-medium">{t("rebuildTitle")}</p>
            <p className="text-sm text-muted-foreground">
              {t("rebuildDescription")}
            </p>
          </div>
          <CapabilityTip cap="delete_databases">
            <ConfirmAction
              trigger={
                <Button variant="destructive" size="sm" disabled={!canDelete}>
                  <Hammer className="size-4" />
                  {t("rebuild")}
                </Button>
              }
              title={t("rebuildConfirmTitle", { name: db.name })}
              description={t.rich("rebuildConfirmBody", {
                strong: (c) => <strong>{c}</strong>,
              })}
              consequence={t("rebuildConsequence")}
              confirmLabel={t("rebuildTitle")}
              confirmText={db.name}
              successMessage={t("rebuilt")}
              onConfirm={async () => {
                const res = await gqlAction(
                  `mutation($id: ID!) { wipeDatabase(id: $id) { id } }`,
                  { id: db.id },
                );
                if (res.ok) router.refresh();
                return res;
              }}
            />
          </CapabilityTip>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 p-4">
          <div className="min-w-56 flex-1 space-y-1">
            <p className="text-sm font-medium">{td("confirm")}</p>
            <p className="text-sm text-muted-foreground">
              {t("deleteDescription")}
            </p>
          </div>
          <CapabilityTip cap="delete_databases">
            <Button
              variant="destructive"
              size="sm"
              disabled={!canDelete}
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="size-4" />
              {ta("delete")}
            </Button>
          </CapabilityTip>
        </div>
      </CardContent>

      <DeleteDatabaseDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        databaseId={db.id}
        databaseName={db.name}
        onDeleted={() => router.push("/storage")}
      />
    </Card>
  );
}
