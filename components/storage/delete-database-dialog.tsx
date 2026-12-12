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
  const names = Array.isArray(connected) ? connected : [];
  return (
    <DeleteWithArtifacts
      open={open}
      onOpenChange={onOpenChange}
      targetName={databaseName}
      title={t("title")}
      description={t("description", { name: databaseName })}
      consequence={
        connected === "failed"
          ? t("consequenceUnknown")
          : names.length > 0
            ? t("consequence", { apps: names.join(", "), count: names.length })
            : undefined
      }
      confirmDisabled={connected === null}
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
// null while loading: the delete waits for the warning it would otherwise skip.
function useConnectedApps(
  databaseId: string | null,
): string[] | "failed" | null {
  const [read, setRead] = React.useState<{
    id: string;
    names: string[] | "failed";
  } | null>(null);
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
        if (alive) setRead({ id: databaseId, names: [...new Set(all)] });
      })
      .catch(() => {
        if (alive) setRead({ id: databaseId, names: "failed" });
      });
    return () => {
      alive = false;
    };
  }, [databaseId]);
  return read && read.id === databaseId ? read.names : null;
}
