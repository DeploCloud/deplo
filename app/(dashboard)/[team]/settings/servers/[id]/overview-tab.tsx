"use client";

import * as React from "react";
import {
  ArrowRight,
  Cpu,
  HardDrive,
  Info,
  KeyRound,
  MemoryStick,
  RefreshCw,
} from "lucide-react";
import { useTranslations } from "next-intl";

import Link from "@/components/ui/link";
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
import { Progress } from "@/components/ui/progress";
import { Bone } from "@/components/ui/skeleton";
import { InfoTip } from "@/components/ui/info-tip";
import { AppLogo } from "@/components/shared/project-logo";
import { StatusDot } from "@/components/shared/status-badge";
import { HostUnavailable } from "@/components/servers/host-unavailable";
import { AgentUpdateStatus } from "@/components/servers/agent-update-status";
import { DB_NAMES } from "@/components/storage/db-engines";
import { useRouter } from "@/lib/nav";
import { cn } from "@/lib/utils";
import type { ServerUsage } from "@/lib/types/server";
import type { DatabaseType } from "@/lib/types/database";
import type { ServerWorkload } from "@/lib/data/servers/workloads";
import { AgentVersionBadge, agentBadge } from "../agent-version-badge";
import { HostClock } from "./host-clock";
import { useInstallCommand } from "./install-command";
import type { Reading } from "./host-info";
import type { HostReading, ServerSummary } from "./server-detail-tabs";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";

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

const pct = (used: number, total: number) =>
  total > 0 ? Math.min(100, (used / total) * 100) : 0;

function UsageTiles({
  usage,
  loading,
}: {
  usage: ServerUsage | null;
  loading: boolean;
}) {
  const t = useTranslations("servers");
  const f = useFormats();
  const tiles = [
    {
      icon: Cpu,
      label: t("usage.cpu"),
      value: usage ? `${Math.round(usage.cpu)}%` : "-",
      of: usage ? t("overview.ofCores", { count: usage.cores }) : "",
      percent: usage?.cpu ?? 0,
    },
    {
      icon: MemoryStick,
      label: t("usage.memory"),
      value: usage ? f.bytes(usage.memUsed) : "-",
      of: usage ? t("overview.of", { total: f.bytes(usage.memTotal) }) : "",
      percent: usage ? pct(usage.memUsed, usage.memTotal) : 0,
    },
    {
      icon: HardDrive,
      label: t("usage.disk"),
      value: usage ? f.bytes(usage.diskUsed) : "-",
      of: usage ? t("overview.of", { total: f.bytes(usage.diskTotal) }) : "",
      percent: usage ? pct(usage.diskUsed, usage.diskTotal) : 0,
    },
  ];
  return (
    <Card className="grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      {tiles.map((tile) => (
        <div key={tile.label} className="space-y-3 p-5">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <tile.icon className="size-3.5" />
            {tile.label}
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl font-semibold tabular-nums">
              <Bone loading={loading}>{tile.value}</Bone>
            </span>
            <span className="text-xs text-muted-foreground">{tile.of}</span>
          </div>
          <Progress
            value={usage ? Math.max(tile.percent, 1) : 0}
            aria-label={tile.label}
            className="h-1.5"
          />
        </div>
      ))}
    </Card>
  );
}

function kindLabel(
  t: ReturnType<typeof useTranslations<"servers.overview">>,
  w: ServerWorkload,
) {
  if (w.kind === "app") return t("kindApp");
  return DB_NAMES[w.engine as DatabaseType] ?? t("kindDatabase");
}

/** Running first, heaviest first: what a look at a busy server is for. */
function busiest(workloads: ServerWorkload[]) {
  return [...workloads]
    .sort(
      (a, b) =>
        Number(b.status === "active") - Number(a.status === "active") ||
        (b.memUsed ?? 0) - (a.memUsed ?? 0),
    )
    .slice(0, 5);
}

function RunsHere({
  workloads,
  onSeeAll,
  loading,
}: {
  workloads: ServerWorkload[];
  onSeeAll: () => void;
  loading: boolean;
}) {
  const apps = workloads.filter((w) => w.kind === "app").length;
  const databases = workloads.length - apps;
  const teams = new Set(workloads.map((w) => w.teamSlug)).size;
  const t = useTranslations("servers.overview");

  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 pb-3">
        <div className="min-w-0">
          <CardTitle className="text-base">{t("runsHere")}</CardTitle>
          <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
            <Bone loading={loading}>
              {workloads.length === 0
                ? t("nothingYet")
                : t("summary", { apps, databases, teams })}
            </Bone>
          </p>
        </div>
        {workloads.length > 0 && (
          <Button variant="ghost" size="sm" onClick={onSeeAll}>
            {t("seeAll")}
            <ArrowRight className="size-4" />
          </Button>
        )}
      </CardHeader>
      {loading ? (
        <div className="flex-1 divide-y divide-border border-t border-border">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex items-center gap-3 px-6 py-3">
              <Bone box className="size-5 rounded-md">
                <span />
              </Bone>
              <div className="min-w-0 flex-1">
                <Bone>workload-name</Bone>
                <div className="mt-1 text-xs">
                  <Bone>Team · App</Bone>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : workloads.length === 0 ? (
        <p className="flex flex-1 items-center justify-center border-t border-border p-6 text-center text-sm text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <div className="flex-1 divide-y divide-border border-t border-border">
          {busiest(workloads).map((w) => (
            <WorkloadRow key={w.id} w={w} />
          ))}
        </div>
      )}
    </Card>
  );
}

function WorkloadRow({ w }: { w: ServerWorkload }) {
  const t = useTranslations("servers.overview");
  const f = useFormats();
  const body = (
    <>
      <AppLogo logo={w.logo} tone={w.logoTone} size={20} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{w.name}</div>
        <div className="mt-1 truncate text-xs text-muted-foreground">
          {w.teamName} · {kindLabel(t, w)}
        </div>
      </div>
      <span className="w-14 text-right text-xs text-muted-foreground tabular-nums max-sm:hidden">
        {w.cpu == null ? "-" : `${f.fixed(w.cpu, 1)}%`}
      </span>
      <span className="w-20 text-right text-xs text-muted-foreground tabular-nums">
        {w.memUsed == null ? "-" : f.bytes(w.memUsed)}
      </span>
      <StatusDot status={w.status as never} />
    </>
  );
  const row = "flex items-center gap-3 px-6 py-3";
  return w.href ? (
    <Link href={w.href} className={cn(row, "hover:bg-surface")}>
      {body}
    </Link>
  ) : (
    <div className={row}>{body}</div>
  );
}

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
      <dd className="min-w-0 truncate text-right text-sm">{children}</dd>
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

function Details({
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
