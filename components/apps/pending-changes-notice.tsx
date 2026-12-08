"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WarningNotice } from "@/components/shared/warning-notice";
import { RedeployButton } from "@/components/apps/redeploy-button";
import { useAppCan } from "@/components/apps/app-capabilities";
import { gqlAction } from "@/lib/graphql-client";

export function PendingChangesNotice({
  appId,
  slug,
  pendingChangesAt,
  neverDeployed,
}: {
  appId: string;
  slug: string;
  pendingChangesAt: string | null;
  neverDeployed: boolean;
}) {
  const t = useTranslations("app.pendingChanges");
  const tc = useTranslations("common");
  const router = useRouter();
  const canDeploy = useAppCan("deploy_apps");
  const canDismiss = useAppCan("manage_env");
  const [pending, startTransition] = React.useTransition();
  if (!pendingChangesAt || neverDeployed) return null;

  function dismiss() {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($appId: ID!) { dismissPendingChanges(id: $appId) }`,
        { appId },
      );
      if (res.ok) router.refresh();
      else toast.error(res.error);
    });
  }

  return (
    <WarningNotice
      title={t("title")}
      actions={
        <>
          {canDeploy && <RedeployButton appId={appId} slug={slug} />}
          {canDismiss && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={tc("dismiss")}
              disabled={pending}
              onClick={dismiss}
            >
              <X className="size-3.5" />
            </Button>
          )}
        </>
      }
    >
      {canDeploy ? t("deploy") : t("nextDeploy")}
    </WarningNotice>
  );
}
