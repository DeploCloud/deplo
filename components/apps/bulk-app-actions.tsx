"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Layers, Play, RefreshCw, RotateCw, Square } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { MenuSubTooltip, SimpleTooltip } from "@/components/ui/tooltip";
import { gqlAction } from "@/lib/graphql-client";

type BulkAction = "start" | "stop" | "restart" | "redeploy";

type MenuKit = {
  Item: React.ElementType;
  Sub: React.ElementType;
  SubTrigger: React.ElementType;
  SubContent: React.ElementType;
};

const COPY: Record<
  BulkAction,
  {
    icon: LucideIcon;
    destructive: boolean;
    deploys?: boolean;
  }
> = {
  start: { icon: Play, destructive: false },
  stop: { icon: Square, destructive: true },
  restart: { icon: RefreshCw, destructive: true },
  redeploy: { icon: RotateCw, destructive: false, deploys: true },
};

export function useBulkAppActions({
  scope,
  name,
  appCount,
  canControl,
  canDeploy,
}: {
  scope: { folderId: string } | { projectId: string };
  name: string;
  appCount: number;
  canControl: boolean;
  canDeploy: boolean;
}): {
  available: boolean;
  items: (K: MenuKit) => React.ReactNode;
  dialog: React.ReactNode;
} {
  const t = useTranslations("overview.bulkActions");
  const router = useRouter();
  const [confirming, setConfirming] = React.useState<BulkAction | null>(null);

  const offered = (Object.keys(COPY) as BulkAction[]).filter((a) =>
    COPY[a].deploys ? canDeploy : canControl,
  );
  if (appCount === 0 || offered.length === 0) {
    return { available: false, items: () => null, dialog: null };
  }

  async function run(action: BulkAction) {
    const vars =
      "folderId" in scope
        ? { folderId: scope.folderId }
        : { projectId: scope.projectId };
    const res = await gqlAction<
      Record<string, { ok: number; failed: number; error: string | null }>,
      { ok: number; failed: number; error: string | null }
    >(
      action === "redeploy"
        ? `mutation($folderId: ID, $projectId: ID) {
             bulkRedeployApps(folderId: $folderId, projectId: $projectId) { ok failed error }
           }`
        : `mutation($action: BulkAppAction!, $folderId: ID, $projectId: ID) {
             bulkAppAction(action: $action, folderId: $folderId, projectId: $projectId) { ok failed error }
           }`,
      action === "redeploy" ? vars : { action, ...vars },
      (d) => d.bulkRedeployApps ?? d.bulkAppAction,
    );
    if (!res.ok) return res;
    const { ok, failed, error } = res.data!;
    if (ok === 0) {
      return {
        ok: false as const,
        error: error ?? t("noneYours"),
      };
    }
    router.refresh();
    if (failed > 0) {
      toast.error(
        t(`${action}.partial`, {
          ok,
          count: ok + failed,
          error: String(error),
        }),
      );
      return { ok: true as const };
    }
    toast.success(t(`${action}.done`, { count: ok }));
    return { ok: true as const };
  }

  const items = (K: MenuKit) => (
    <MenuSubTooltip
      Sub={K.Sub}
      SubTrigger={K.SubTrigger}
      SubContent={K.SubContent}
      content={t("menuTip", { count: appCount })}
      trigger={
        <>
          <Layers className="size-4" />
          {t("actions")}
        </>
      }
    >
      {offered.map((action) => {
        const { icon: Icon } = COPY[action];
        return (
          <SimpleTooltip
            key={action}
            content={t(`${action}.description`, { count: appCount, name })}
            side="left"
          >
            <K.Item onSelect={() => setConfirming(action)}>
              <Icon className="size-4" />
              {t(`${action}.label`)}
            </K.Item>
          </SimpleTooltip>
        );
      })}
    </MenuSubTooltip>
  );

  const action = confirming;
  const dialog = action ? (
    <ConfirmAction
      open
      onOpenChange={(o) => {
        if (!o) setConfirming(null);
      }}
      title={t(`${action}.title`)}
      description={t(`${action}.description`, { count: appCount, name })}
      confirmLabel={t(`${action}.confirm`)}
      variant={COPY[action].destructive ? "destructive" : "default"}
      onConfirm={() => run(action)}
    />
  ) : null;

  return { available: true, items, dialog };
}
