"use client";

import { RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { useServerHealth } from "./server-health-provider";
import { Spinner } from "@/components/ui/spinner";

export function RefreshFleetButton() {
  const t = useTranslations("servers.list");
  const { checkAll, sweeping } = useServerHealth();

  return (
    <SimpleTooltip content={t("refreshTip")}>
      <Button
        variant="outline"
        size="sm"
        onClick={checkAll}
        disabled={sweeping}
      >
        <Spinner icon={RefreshCw} spinning={sweeping} className="size-4" />
        <RefreshLabel sweeping={sweeping} />
      </Button>
    </SimpleTooltip>
  );
}

// Both words share one cell, so the header does not reflow when a sweep starts or ends.
export function RefreshLabel({ sweeping }: { sweeping: boolean }) {
  const t = useTranslations("servers.list");
  return (
    <span className="grid justify-items-center">
      <span className={cn("col-start-1 row-start-1", sweeping && "invisible")}>
        {t("refresh")}
      </span>
      <span className={cn("col-start-1 row-start-1", !sweeping && "invisible")}>
        {t("refreshing")}
      </span>
    </span>
  );
}
