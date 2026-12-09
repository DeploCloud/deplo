"use client";

import * as React from "react";
import { Brush } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { SimpleTooltip } from "@/components/ui/tooltip";
import { gqlAction } from "@/lib/graphql-client";
import { Spinner } from "@/components/ui/spinner";

/** The server's Reclaim disk cleanup, started from wherever its disk is shown. */
export function CleanupNowButton({
  serverId,
  serverName,
}: {
  serverId: string;
  serverName: string;
}) {
  const t = useTranslations("monitoring.cleanup");
  const ts = useTranslations("servers.actions");
  const [pending, start] = React.useTransition();

  function run() {
    start(async () => {
      const res = await gqlAction(
        /* GraphQL */ `
          mutation RunDockerCleanupNow($serverId: ID!) {
            runCleanupNow(serverId: $serverId) {
              id
            }
          }
        `,
        { serverId },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(ts("cleanupStarted", { name: serverName }));
    });
  }

  return (
    <SimpleTooltip content={t("tip")}>
      <button
        type="button"
        onClick={run}
        disabled={pending}
        className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-xs leading-none text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
      >
        {pending ? (
          <Spinner className="size-3" />
        ) : (
          <Brush className="size-3" />
        )}
        {t("button")}
      </button>
    </SimpleTooltip>
  );
}
