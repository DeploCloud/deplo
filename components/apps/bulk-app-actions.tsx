"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { Play, Power, RefreshCw, RotateCw, Square } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { MenuSubTooltip, SimpleTooltip } from "@/components/ui/tooltip";
import { gqlAction } from "@/lib/graphql-client";
import type { MenuKit } from "@/components/apps/menu-kit";

export const BulkActionsIcon = Power;

type BulkAction = "start" | "stop" | "restart" | "redeploy";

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
  name = "",
  appCount,
  canControl,
  canDeploy,
}: {
  scope: { folderId: string } | { projectId: string } | { appIds: string[] };
  name?: string;
  appCount: number;
  canControl: boolean;
  canDeploy: boolean;
}): {
  available: boolean;
  items: (K: MenuKit) => React.ReactNode;
  entries: (K: MenuKit) => React.ReactNode;
  dialog: React.ReactNode;
} {
  const t = useTranslations("overview.bulkActions");
  const router = useRouter();
  const [confirming, setConfirming] = React.useState<BulkAction | null>(null);

  const offered = (Object.keys(COPY) as BulkAction[]).filter((a) =>
    COPY[a].deploys ? canDeploy : canControl,
  );
  if (appCount === 0 || offered.length === 0) {
    return {
      available: false,
      items: () => null,
      entries: () => null,
      dialog: null,
    };
  }

  const describe = (action: BulkAction) =>
    t(`${action}.${"appIds" in scope ? "selected" : "description"}`, {
      count: appCount,
      name,
    });

  async function run(action: BulkAction) {
    const res = await gqlAction<
      Record<string, { ok: number; failed: number; error: string | null }>,
      { ok: number; failed: number; error: string | null }
    >(
      action === "redeploy"
        ? `mutation($folderId: ID, $projectId: ID, $appIds: [ID!]) {
             bulkRedeployApps(folderId: $folderId, projectId: $projectId, appIds: $appIds) { ok failed error }
           }`
        : `mutation($action: BulkAppAction!, $folderId: ID, $projectId: ID, $appIds: [ID!]) {
             bulkAppAction(action: $action, folderId: $folderId, projectId: $projectId, appIds: $appIds) { ok failed error }
           }`,
      action === "redeploy" ? scope : { action, ...scope },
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

  const entries = (K: MenuKit) =>
    offered.map((action) => {
      const { icon: Icon } = COPY[action];
      return (
        <SimpleTooltip key={action} content={describe(action)} side="left">
          <K.Item onSelect={() => setConfirming(action)}>
            <Icon className="size-4" />
            {t(`${action}.label`)}
          </K.Item>
        </SimpleTooltip>
      );
    });

  const items = (K: MenuKit) => (
    <MenuSubTooltip
      Sub={K.Sub}
      SubTrigger={K.SubTrigger}
      SubContent={K.SubContent}
      content={t("menuTip", { count: appCount })}
      trigger={
        <>
          <BulkActionsIcon className="size-4" />
          {t("actions")}
        </>
      }
    >
      {entries(K)}
    </MenuSubTooltip>
  );

  const action = confirming;
  const dialog = action ? (
    <ConfirmAction
      open
      onOpenChange={(o) => {
        if (!o) setConfirming(null);
      }}
      title={t(`${action}.title`, { count: appCount })}
      description={describe(action)}
      confirmLabel={t(`${action}.confirm`)}
      variant={COPY[action].destructive ? "destructive" : "default"}
      onConfirm={() => run(action)}
    />
  ) : null;

  return { available: true, items, entries, dialog };
}
