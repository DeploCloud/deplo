"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gqlAction } from "@/lib/graphql-client";
import type { TeamRoleDTO } from "@/lib/data/roles/role-list";

/** Resetting a default role, or deleting one the team made. */
export function RoleActions({
  role,
  canManage,
}: {
  role: TeamRoleDTO;
  canManage: boolean;
}) {
  const t = useTranslations("members");
  const tc = useTranslations("common");
  const router = useRouter();
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [resetOpen, setResetOpen] = React.useState(false);
  return (
    <>
      {canManage && role.builtinKey && role.modified && !role.locked && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={() => setResetOpen(true)}
        >
          <RotateCcw className="size-4" />
          {t("roles.editor.reset")}
        </Button>
      )}
      {canManage && !role.builtinKey && (
        <Button
          type="button"
          variant="outline"
          className="w-full text-destructive hover:text-destructive"
          onClick={() => setDeleteOpen(true)}
        >
          <Trash2 className="size-4" />
          {t("roles.editor.delete")}
        </Button>
      )}
      <ConfirmAction
        open={resetOpen}
        onOpenChange={setResetOpen}
        title={t("roles.editor.resetTitle", { name: role.name })}
        description={t("roles.editor.resetDescription", {
          count: role.memberCount,
        })}
        confirmLabel={tc("reset")}
        variant="default"
        successMessage={t("roles.editor.resetDone")}
        onConfirm={async () => {
          const res = await gqlAction(
            `mutation($id: ID!) { resetRole(id: $id) }`,
            { id: role.id },
          );
          if (res.ok) router.refresh();
          return res;
        }}
      />
      <ConfirmAction
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t("roles.editor.deleteTitle")}
        description={
          role.memberCount > 0
            ? t("roles.editor.deleteHeld", {
                count: role.memberCount,
                name: role.name,
              })
            : t("roles.editor.deleteNobody", { name: role.name })
        }
        confirmLabel={t("roles.editor.deleteConfirm")}
        confirmDisabled={role.memberCount > 0}
        successMessage={t("roles.editor.deleted")}
        onConfirm={async () => {
          const res = await gqlAction(
            `mutation($id: ID!) { deleteRole(id: $id) }`,
            { id: role.id },
          );
          if (res.ok) {
            router.push("/settings/roles");
            router.refresh();
          }
          return res;
        }}
      />
    </>
  );
}
