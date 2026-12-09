"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { DeleteWithArtifacts } from "@/components/shared/delete-with-artifacts";
import { gql, gqlAction } from "@/lib/graphql-client";

export function DeleteDatabaseDialog({
  open,
  onOpenChange,
  databaseId,
  databaseName,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  databaseId: string;
  databaseName: string;
  onDeleted: () => void;
}) {
  const t = useTranslations("databases.delete");
  const connected = useConnectedApps(open ? databaseId : null);
  return (
    <DeleteWithArtifacts
      open={open}
      onOpenChange={onOpenChange}
      targetName={databaseName}
      title={t("title")}
      description={t("description", { name: databaseName })}
      consequence={
        connected.length > 0
          ? t("consequence", {
              apps: connected.join(", "),
              count: connected.length,
            })
          : undefined
      }
      confirmLabel={t("confirm")}
      successMessage={t("deleted")}
      forceRetry={{
        label: t("forceLabel"),
        description: t("forceDescription"),
        confirmLabel: t("forceConfirm"),
        successMessage: t("forceDeleted"),
      }}
      deleteMutation={({ force }) =>
        gqlAction(
          `mutation($id: ID!, $force: Boolean) { deleteDatabase(id: $id, force: $force) }`,
          { id: databaseId, force },
        )
      }
      onDeleted={onDeleted}
    />
  );
}

// Read when the dialog opens: the card and menu callers have no links of their own.
function useConnectedApps(databaseId: string | null): string[] {
  const [names, setNames] = React.useState<string[]>([]);
  React.useEffect(() => {
    if (!databaseId) return;
    let alive = true;
    gql<{ databaseAppLinks: { links: { appName: string }[] } | null }>(
      /* GraphQL */ `
        query ($id: ID!) {
          databaseAppLinks(databaseId: $id) {
            links {
              appName
            }
          }
        }
      `,
      { id: databaseId },
    )
      .then((d) => {
        const all = d.databaseAppLinks?.links.map((l) => l.appName) ?? [];
        if (alive) setNames([...new Set(all)]);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [databaseId]);
  return names;
}
