"use client";

import * as React from "react";
import { Info, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Bone } from "@/components/ui/skeleton";
import { InfoTip } from "@/components/ui/info-tip";
import { HostUnavailable } from "@/components/servers/host-unavailable";
import { AgentUpdateStatus } from "@/components/servers/agent-update-status";
import { useRouter } from "@/lib/nav";
import {
  AgentVersionBadge,
  agentBadge,
} from "@/app/(dashboard)/[team]/settings/servers/agent-version-badge";
import { HostClock } from "./host-clock";
import type { Reading } from "./host-info";
import type { HostReading, ServerSummary } from "./server-detail-tabs";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

function Fact({
  label,
  children,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right text-sm break-words">{children}</dd>
    </div>
  );
}

function AgentFact({ server }: { server: ServerSummary }) {
  const t = useTranslations("servers");
  const ta = useTranslations("servers.agent");
  const badge = server.agentVersion
    ? agentBadge(
        ta,
        server.agentVersion,
        server.expectedAgentVersion,
        server.agentReach,
      )
    : null;
  if (!badge || badge.variant !== "muted" || badge.tip)
    return (
      <AgentVersionBadge
        version={server.agentVersion}
        expected={server.expectedAgentVersion}
        reach={server.agentReach}
      />
    );
  return (
    <span className="inline-flex items-center gap-2">
      <span className="font-mono">v{server.agentVersion}</span>
      <span className="text-[var(--success)]">{t("overview.upToDate")}</span>
    </span>
  );
}

function formatUptime(sec: number): string {
  if (sec <= 0) return "-";
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function Details({
  server,
  access,
  host,
  loading,
}: {
  server: ServerSummary;
  access: string;
  host: HostReading;
  loading: boolean;
}) {
  const t = useTranslations("servers");
  const tc = useTranslations("common");
  const router = useRouter();
  const [more, setMore] = React.useState(false);
  const info = host.reading?.info ?? null;
  const reading = !loading && !host.loading;

  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="pb-1">
        <CardTitle className="text-base">{t("overview.details")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        <dl className="divide-y divide-border">
          <Fact label={t("overview.role")}>
            <Bone loading={loading}>{t(`roles.${server.role}.title`)}</Bone>
          </Fact>
          <Fact label={t("overview.access")}>
            <Bone loading={loading}>{access}</Bone>
          </Fact>
          <Fact label={t("overview.agent")}>
            <Bone box loading={loading}>
              <AgentFact server={server} />
            </Bone>
          </Fact>
          {!host.error && (
            <>
              <Fact label={t("overview.system")}>
                <Bone loading={!reading}>{info?.osPretty || "-"}</Bone>
              </Fact>
              <Fact label={t("overview.processor")}>
                <Bone loading={!reading}>
                  {info
                    ? t("overview.processorValue", {
                        count: info.cpuCores,
                        arch: info.arch || "-",
                      })
                    : "8 cores · x86_64"}
                </Bone>
              </Fact>
              <Fact label={t("overview.uptime")}>
                <Bone loading={!reading}>
                  {info ? formatUptime(info.uptimeSec) : "1d 4h"}
                </Bone>
              </Fact>
            </>
          )}
        </dl>
        {host.error && (
          <HostUnavailable
            title={t("overview.hostUnavailable")}
            reason={host.error}
          />
        )}
        {!loading && (
          <div className="mt-2 empty:hidden">
            <AgentUpdateStatus
              serverId={server.id}
              reach={server.agentReach}
              update={server.agentUpdate}
              onSettled={() => router.refresh()}
            />
          </div>
        )}
        <div className="mt-auto flex items-center gap-1 pt-2">
          {info && (
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2 text-muted-foreground"
              onClick={() => setMore(true)}
            >
              <Info className="size-4" />
              {t("overview.moreDetails")}
            </Button>
          )}
          {host.error && (
            <Button
              variant="ghost"
              size="sm"
              className="-ml-2 text-muted-foreground"
              onClick={host.retry}
              disabled={host.loading}
            >
              <Spinner
                icon={RefreshCw}
                spinning={host.loading}
                className="size-4"
              />
              {tc("tryAgain")}
            </Button>
          )}
        </div>
      </CardContent>
      {host.reading && (
        <MachineDialog
          name={server.name}
          host={host}
          reading={host.reading}
          open={more}
          onOpenChange={setMore}
        />
      )}
    </Card>
  );
}

/** Everything else the agent read about the machine. */
function MachineDialog({
  name,
  host,
  reading,
  open,
  onOpenChange,
}: {
  name: string;
  host: HostReading;
  reading: Reading;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("servers");
  const tc = useTranslations("common");
  const f = useFormats();
  const { info } = reading;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("overview.machine.title", { name })}</DialogTitle>
          <DialogDescription>
            {t("overview.machine.description")}
          </DialogDescription>
        </DialogHeader>
        <dl className="divide-y divide-border">
          <Fact label={t("overview.processor")}>{info.cpuModel || "-"}</Fact>
          <Fact label={t("overview.machine.cores")}>
            {info.cpuThreads > 0
              ? t("overview.machine.coresThreads", {
                  cores: info.cpuCores,
                  threads: info.cpuThreads,
                })
              : t("overview.machine.coresOnly", { cores: info.cpuCores })}
          </Fact>
          <Fact label={t("overview.machine.memory")}>
            {f.bytes(info.memTotalBytes)}
          </Fact>
          <Fact label={t("overview.machine.disk")}>
            {t("overview.machine.diskUsed", {
              used: f.bytes(info.diskUsedBytes),
              total: f.bytes(info.diskTotalBytes),
            })}
          </Fact>
          <Fact label={t("overview.machine.kernel")}>
            <span className="font-mono">{info.kernel || "-"}</span>
          </Fact>
          <Fact label={t("overview.machine.docker")}>
            <span className="font-mono">{info.dockerVersion || "-"}</span>
          </Fact>
          <Fact
            label={
              <span className="flex items-center gap-1">
                {t("overview.machine.dockerData")}
                <InfoTip
                  content={t("overview.machine.dockerDataTip")}
                  docs="servers.advanced"
                />
              </span>
            }
          >
            <span className="font-mono">{info.dockerRootDir || "-"}</span>
          </Fact>
          <Fact label={t("overview.machine.clock")}>
            <HostClock reading={reading} />
          </Fact>
        </dl>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={host.retry}
            disabled={host.loading}
          >
            <Spinner
              icon={RefreshCw}
              spinning={host.loading}
              className="size-4"
            />
            {t("list.refresh")}
          </Button>
          <Button onClick={() => onOpenChange(false)}>{tc("done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
