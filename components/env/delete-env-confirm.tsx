"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gqlAction } from "@/lib/graphql-client";

export function DeleteEnvConfirm({
  id,
  onClose,
  onRemove,
  onRestore,
}: {
  id: string | null;
  onClose: () => void;
  onRemove: (rowKey: string) => void;
  onRestore: (rowKey: string) => void;
}) {
  const t = useTranslations("env");
  const router = useRouter();
  return (
    <ConfirmAction
      open={id !== null}
      onOpenChange={(v) => !v && onClose()}
      title={t("fields.deleteTitle")}
      description={t("fields.deleteDescription")}
      confirmLabel={t("fields.delete")}
      successMessage={t("fields.deleted")}
      optimistic
      onConfirm={async () => {
        const envId = id!;
        const key = `standalone:${envId}`;
        onRemove(key);
        const res = await gqlAction<{ deleteEnv: boolean }>(
          `mutation($id: ID!) { deleteEnv(id: $id) }`,
          { id: envId },
        );
        if (res.ok) router.refresh();
        else onRestore(key);
        return res;
      }}
    />
  );
}
