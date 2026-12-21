"use client";

import * as React from "react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { DisconnectAppsDialog } from "@/components/storage/disconnect-apps-dialog";
import { gqlAction } from "@/lib/graphql-client";
import { useRouter } from "@/lib/nav";

export interface ConnectedApp {
  appId: string;
  appName: string;
  environmentId: string | null;
}

type Asking =
  | { kind: "withApp"; environmentId: string | null; app: ConnectedApp }
  | { kind: "disconnect"; apps: string[] };

// A connected app reaches its database only from its own environment (ADR-0028): one app moves
// along, several have to be disconnected first.
export function useMoveDatabase({
  databaseId,
  databaseName,
}: {
  databaseId: string;
  databaseName: string;
}) {
  const t = useTranslations("databases.card");
  const tm = useTranslations("databases.moveWithApp");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [open, setOpen] = React.useState(false);
  const [asking, setAsking] = React.useState<Asking | null>(null);

  const run = async (environmentId: string | null, withApp: boolean) => {
    const res = await gqlAction(
      /* GraphQL */ `
        mutation ($id: ID!, $environmentId: ID, $withApp: Boolean) {
          moveDatabaseToEnvironment(
            id: $id
            environmentId: $environmentId
            withApp: $withApp
          )
        }
      `,
      { id: databaseId, environmentId, withApp },
    );
    if (res.ok) router.refresh();
    return res;
  };

  function ask(next: Asking) {
    setAsking(next);
    setOpen(true);
  }

  function move(environmentId: string | null, links: ConnectedApp[]) {
    const apps = [...new Map(links.map((l) => [l.appId, l])).values()];
    const apart = apps.filter((a) => a.environmentId !== environmentId);
    if (apart.length === 1)
      return ask({ kind: "withApp", environmentId, app: apart[0]! });
    if (apart.length > 1)
      return ask({ kind: "disconnect", apps: apps.map((a) => a.appName) });
    startTransition(async () => {
      const res = await run(environmentId, false);
      if (!res.ok) toast.error(res.error);
      else
        toast.success(
          environmentId ? t("movedToEnvironment") : t("movedOutOfEnvironment"),
        );
    });
  }

  const dialog =
    asking?.kind === "withApp" ? (
      <ConfirmAction
        open={open}
        onOpenChange={setOpen}
        variant="default"
        title={tm("title", { app: asking.app.appName })}
        description={tm.rich("description", {
          app: asking.app.appName,
          name: databaseName,
          strong: (c) => <strong>{c}</strong>,
        })}
        confirmLabel={tm("confirm")}
        successMessage={tm("success", {
          app: asking.app.appName,
          name: databaseName,
        })}
        onConfirm={() => run(asking.environmentId, true)}
      />
    ) : asking ? (
      <DisconnectAppsDialog
        open={open}
        onOpenChange={setOpen}
        databaseId={databaseId}
        databaseName={databaseName}
        apps={asking.apps}
      />
    ) : null;

  return { move, pending, dialog };
}
