"use client";

import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DocsLink } from "@/components/ui/docs-link";
import { gqlAction } from "@/lib/graphql-client";
import { useRouter } from "@/lib/nav";
import { useFormats } from "@/lib/i18n/format";

// A connected app reaches its database only from its own environment, so a move waits for this.
export function DisconnectAppsDialog({
  open,
  onOpenChange,
  databaseId,
  databaseName,
  apps,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  databaseId: string;
  databaseName: string;
  apps: string[];
}) {
  const t = useTranslations("databases.disconnect");
  const f = useFormats();
  const router = useRouter();
  return (
    <ConfirmAction
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={
        <>
          {t.rich("description", {
            name: databaseName,
            apps: f.list(apps),
            strong: (c) => <strong>{c}</strong>,
          })}{" "}
          <DocsLink topic="databases.connect" />
        </>
      }
      consequence={t("consequence", {
        count: apps.length,
        name: databaseName,
      })}
      confirmLabel={t("confirm")}
      successMessage={t("success")}
      onConfirm={async () => {
        const res = await gqlAction(
          /* GraphQL */ `
            mutation ($databaseId: ID!) {
              disconnectDatabaseFromAllApps(databaseId: $databaseId)
            }
          `,
          { databaseId },
        );
        if (res.ok) router.refresh();
        return res;
      }}
    />
  );
}
