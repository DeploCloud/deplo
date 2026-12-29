"use client";

import { KeyRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { ServerUsage } from "@/lib/types/server";
import type { ServerWorkload } from "@/lib/data/servers/workloads";
import { useInstallCommand } from "./install-command";
import type { HostReading, ServerSummary } from "./server-detail-tabs";
import { UsageTiles } from "./usage-tiles";
import { RunsHere } from "./runs-here";
import { Details } from "./server-details";

export function OverviewTab({
  server,
  usage,
  workloads,
  access,
  host,
  onSeeAll,
  loading = false,
}: {
  server: ServerSummary;
  usage: ServerUsage | null;
  workloads: ServerWorkload[];
  access: string;
  host: HostReading;
  onSeeAll: () => void;
  loading?: boolean;
}) {
  return (
    <div className="space-y-6">
      {server.provisioning && <WaitingForAgent server={server} />}
      <UsageTiles usage={usage} loading={loading} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <RunsHere workloads={workloads} onSeeAll={onSeeAll} loading={loading} />
        <Details
          server={server}
          access={access}
          host={host}
          loading={loading}
        />
      </div>
    </div>
  );
}

function WaitingForAgent({ server }: { server: ServerSummary }) {
  const t = useTranslations("servers");
  const install = useInstallCommand(server);
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-sm font-medium">{t("overview.waitingTitle")}</h2>
          <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
            {t("overview.waitingDescription")}
          </p>
        </div>
        <Button onClick={install.reissue} disabled={install.pending}>
          <KeyRound className="size-4" />
          {t("actions.showInstall")}
        </Button>
      </CardContent>
      {install.dialog}
    </Card>
  );
}

export const pct = (used: number, total: number) =>
  total > 0 ? Math.min(100, (used / total) * 100) : 0;
