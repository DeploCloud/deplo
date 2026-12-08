"use client";

import * as React from "react";
import { useRouter } from "@/lib/nav";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { WarningNotice } from "@/components/shared/warning-notice";
import { DocsLink } from "@/components/ui/docs-link";
import { toast } from "sonner";
import { gqlAction } from "@/lib/graphql-client";

const RETRY = /* GraphQL */ `
  mutation RetryNetworkIsolation {
    retryNetworkIsolation
  }
`;

const DISMISS = /* GraphQL */ `
  mutation DismissNetworkIsolationNotice {
    dismissNetworkIsolationNotice
  }
`;

export function NetworkSweepNotice({ failed }: { failed: number }) {
  const t = useTranslations("shared.networkSweep");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, start] = React.useTransition();
  if (failed <= 0) return null;

  const run = (doc: string, field: string, done?: string) =>
    start(async () => {
      const res = await gqlAction<Record<string, boolean>, boolean>(
        doc,
        {},
        (d) => d[field],
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      if (done) toast.success(done);
      router.refresh();
    });

  return (
    <WarningNotice
      title={t("title", { count: failed })}
      actions={
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => run(RETRY, "retryNetworkIsolation", t("retrying"))}
          >
            {tc("tryAgain")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={tc("dismiss")}
            disabled={pending}
            onClick={() => run(DISMISS, "dismissNetworkIsolationNotice")}
          >
            <X className="size-3.5" />
          </Button>
        </>
      }
    >
      {t("body")} <DocsLink topic="network.isolationSweep" />
    </WarningNotice>
  );
}
