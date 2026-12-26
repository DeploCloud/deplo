"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gqlAction } from "@/lib/graphql-client";
import { RecopyDataDialog } from "@/components/shared/recopy-data-dialog";

const ACCEPT_APP = /* GraphQL */ `
  mutation DeployWithoutMigratedData($id: ID!) {
    deployWithoutMigratedData(id: $id) {
      id
      dataCopyError
    }
  }
`;

const ACCEPT_DATABASE = /* GraphQL */ `
  mutation StartWithoutMigratedData($id: ID!) {
    startWithoutMigratedData(id: $id) {
      id
      dataCopyError
    }
  }
`;

export function DataCopyNotice({
  kind,
  id,
  name,
  error,
  canAccept,
  canRecopy,
  move = false,
}: {
  kind: "app" | "database";
  id: string;
  name: string;
  error: string;
  canAccept: boolean;
  canRecopy: boolean;
  move?: boolean;
}) {
  const t = useTranslations("shared.dataCopy");
  const router = useRouter();
  const [recopyOpen, setRecopyOpen] = React.useState(false);
  if (!error) return null;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-[var(--warning)]/30 bg-[var(--warning)]/5 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex items-start gap-2.5 text-sm">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" />
        <div className="space-y-1">
          <p className="font-medium">
            {move ? t("titleMove", { name }) : t("titleMigration", { name })}
          </p>
          <p className="text-muted-foreground">
            {move ? t("bodyMove") : t(`${kind}.body`)}
          </p>
          <p className="rounded bg-muted px-2 py-1 font-mono text-xs break-words text-muted-foreground">
            {error}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {!move && canRecopy && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setRecopyOpen(true)}
          >
            {t("recopy")}
          </Button>
        )}
        {canAccept && (
          <ConfirmAction
            trigger={
              <Button size="sm" variant="outline">
                {t(`${kind}.anyway`)}
              </Button>
            }
            title={t(`${kind}.confirmTitle`, { name })}
            description={t.rich(`${kind}.confirmBody`, {
              name,
              strong: (c) => <strong>{c}</strong>,
            })}
            consequence={t(`${kind}.consequence`)}
            confirmLabel={t(`${kind}.anyway`)}
            successMessage={t(`${kind}.success`, { name })}
            onConfirm={async () => {
              const res = await gqlAction(
                kind === "app" ? ACCEPT_APP : ACCEPT_DATABASE,
                { id },
              );
              if (res.ok) router.refresh();
              return res;
            }}
          />
        )}
      </div>
      <RecopyDataDialog
        open={recopyOpen}
        onOpenChange={setRecopyOpen}
        kind={kind}
        id={id}
        name={name}
      />
    </div>
  );
}
