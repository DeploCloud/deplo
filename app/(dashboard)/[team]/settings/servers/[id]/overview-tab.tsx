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
import {
  SERVER_ROLES,
  type ServerRole,
} from "@/components/servers/server-role-options";
import { useRouter } from "@/lib/nav";
import { cn, formatBytes } from "@/lib/utils";
import type { ServerUsage } from "@/lib/types/server";
import type { DatabaseType } from "@/lib/types/database";
import type { ServerWorkload } from "@/lib/data/servers/workloads";
import { AgentVersionBadge, agentBadge } from "../agent-version-badge";
import { HostClock } from "./host-clock";
import { useInstallCommand } from "./install-command";
import type { Reading } from "./host-info";
import type { HostReading, ServerSummary } from "./server-detail-tabs";

export const roleTitle = (role: ServerRole) =>
  SERVER_ROLES.find((r) => r.id === role)?.title ?? role;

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
  const install = useInstallCommand(server);
  return (
    <Card>
      <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-sm font-medium">Waiting for the server agent</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Run the install command on the server to finish setting it up.
          </p>
        </div>
        <Button onClick={install.reissue} disabled={install.pending}>
          <KeyRound className="size-4" />
          Show install command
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
  const tiles = [
    {
      icon: Cpu,
      label: "CPU",
      value: usage ? `${Math.round(usage.cpu)}%` : "-",
      of: usage ? `of ${usage.cores} core${usage.cores === 1 ? "" : "s"}` : "",
      percent: usage?.cpu ?? 0,
    },
    {
      icon: MemoryStick,
      label: "Memory",
      value: usage ? formatBytes(usage.memUsed) : "-",
      of: usage ? `of ${formatBytes(usage.memTotal)}` : "",
      percent: usage ? pct(usage.memUsed, usage.memTotal) : 0,
    },
    {
      icon: HardDrive,
      label: "Disk",
      value: usage ? formatBytes(usage.diskUsed) : "-",
      of: usage ? `of ${formatBytes(usage.diskTotal)}` : "",
      percent: usage ? pct(usage.diskUsed, usage.diskTotal) : 0,
    },
  ];
  return (
    <Card className="grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      {tiles.map((t) => (
        <div key={t.label} className="space-y-3 p-5">
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <t.icon className="size-3.5" />
            {t.label}
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-2xl font-semibold tabular-nums">
              <Bone loading={loading}>{t.value}</Bone>
            </span>
            <span className="text-xs text-muted-foreground">{t.of}</span>
          </div>
          <Progress
            value={usage ? Math.max(t.percent, 1) : 0}
            aria-label={t.label}
            className="h-1.5"
          />
        </div>
      ))}
    </Card>
  );
}

function kindLabel(w: ServerWorkload) {
  if (w.kind === "app") return "App";
  return DB_NAMES[w.engine as DatabaseType] ?? "Database";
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
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 pb-3">
        <div className="min-w-0">
          <CardTitle className="text-base">Runs here</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            <Bone loading={loading}>
              {workloads.length === 0
                ? "Nothing yet"
                : `${plural(apps, "app")} and ${plural(databases, "database")} from ${plural(teams, "team")}`}
            </Bone>
          </p>
        </div>
        {workloads.length > 0 && (
          <Button variant="ghost" size="sm" onClick={onSeeAll}>
            See all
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
          Apps and databases placed on this server show up here.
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
  const body = (
    <>
      <AppLogo logo={w.logo} tone={w.logoTone} size={20} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{w.name}</div>
        <div className="mt-1 truncate text-xs text-muted-foreground">
          {w.teamName} · {kindLabel(w)}
        </div>
      </div>
      <span className="w-14 text-right text-xs text-muted-foreground tabular-nums max-sm:hidden">
        {w.cpu == null ? "-" : `${w.cpu.toFixed(1)}%`}
      </span>
      <span className="w-20 text-right text-xs text-muted-foreground tabular-nums">
        {w.memUsed == null ? "-" : formatBytes(w.memUsed)}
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
  const badge = server.agentVersion
    ? agentBadge(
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
      <span className="text-[var(--success)]">Up to date</span>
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
  const router = useRouter();
  const [more, setMore] = React.useState(false);
  const info = host.reading?.info ?? null;
  const reading = !loading && !host.loading;

  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="pb-1">
        <CardTitle className="text-base">Details</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col">
        <dl className="divide-y divide-border">
          <Fact label="What it's for">
            <Bone loading={loading}>{roleTitle(server.role)}</Bone>
          </Fact>
          <Fact label="Who can deploy">
            <Bone loading={loading}>{access}</Bone>
          </Fact>
          <Fact label="Server agent">
            <Bone box loading={loading}>
              <AgentFact server={server} />
            </Bone>
          </Fact>
          {!host.error && (
            <>
              <Fact label="System">
                <Bone loading={!reading}>{info?.osPretty || "-"}</Bone>
              </Fact>
              <Fact label="Processor">
                <Bone loading={!reading}>
                  {info
                    ? `${info.cpuCores} core${info.cpuCores === 1 ? "" : "s"} · ${info.arch || "-"}`
                    : "8 cores · x86_64"}
                </Bone>
              </Fact>
              <Fact label="Uptime">
                <Bone loading={!reading}>
                  {info ? formatUptime(info.uptimeSec) : "1d 4h"}
                </Bone>
              </Fact>
            </>
          )}
        </dl>
        {host.error && (
          <HostUnavailable what="Host details" reason={host.error} />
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
              More details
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
              <RefreshCw
                className={cn("size-4", host.loading && "animate-spin")}
              />
              Try again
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
  const { info } = reading;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>About {name}</DialogTitle>
          <DialogDescription>
            What this machine is running, read from the server just now.
          </DialogDescription>
        </DialogHeader>
        <dl className="divide-y divide-border">
          <Fact label="Processor">{info.cpuModel || "-"}</Fact>
          <Fact label="Cores">
            {info.cpuThreads > 0
              ? `${info.cpuCores} cores, ${info.cpuThreads} threads`
              : `${info.cpuCores} cores`}
          </Fact>
          <Fact label="Memory">{formatBytes(info.memTotalBytes)}</Fact>
          <Fact label="Disk">
            {`${formatBytes(info.diskUsedBytes)} of ${formatBytes(info.diskTotalBytes)} used`}
          </Fact>
          <Fact label="Kernel">
            <span className="font-mono">{info.kernel || "-"}</span>
          </Fact>
          <Fact label="Docker">
            <span className="font-mono">{info.dockerVersion || "-"}</span>
          </Fact>
          <Fact
            label={
              <span className="flex items-center gap-1">
                Docker data
                <InfoTip
                  content="Where images and volumes are stored. On a server with a separate data disk this is not the main filesystem."
                  docs="servers.advanced"
                />
              </span>
            }
          >
            <span className="font-mono">{info.dockerRootDir || "-"}</span>
          </Fact>
          <Fact label="Clock">
            <HostClock reading={reading} />
          </Fact>
        </dl>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={host.retry}
            disabled={host.loading}
          >
            <RefreshCw
              className={cn("size-4", host.loading && "animate-spin")}
            />
            Refresh
          </Button>
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
