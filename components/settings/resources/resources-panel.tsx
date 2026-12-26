"use client";

import * as React from "react";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  AppWindow,
  Archive,
  ArrowDownUp,
  ArrowUpRight,
  Cpu,
  Database,
  Gauge,
  HardDrive,
  Layers,
  MemoryStick,
} from "lucide-react";
import type {
  TeamResourcesDTO,
  WorkloadResourcesDTO,
} from "@/lib/data/quotas/resources";
import type { Priority } from "@/lib/data/quotas/priority";
import { gqlAction } from "@/lib/graphql-client";
import { useFormats } from "@/lib/i18n/format";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { TimeAgo } from "@/components/shared/time-ago";
import { UsageMeter } from "@/components/servers/server-usage";
import { NoTeamPlanArt } from "@/components/art/team";
import { TeamNetworkCard, type TeamNetworkView } from "./team-network-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { InfoTip } from "@/components/ui/info-tip";
import Link from "@/components/ui/link";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

const MB = 1024 * 1024;
const GB = 1024 * MB;
const pct = (used: number, total: number) =>
  total > 0 ? Math.min(100, (used / total) * 100) : 0;
// One decimal under 10 cores, whole cores above.
const cores = (milli: number) =>
  milli < 10_000 ? Math.round(milli / 100) / 10 : Math.round(milli / 1000);

function ResourcesHeader({ upgradeUrl }: { upgradeUrl?: string | null }) {
  const t = useTranslations("teams.resources");
  return (
    <PageHeader
      title={t("title")}
      description={t("description")}
      actions={
        upgradeUrl ? (
          <Button asChild>
            <a href={upgradeUrl} target="_blank" rel="noopener noreferrer">
              <ArrowUpRight className="size-4" />
              {t("upgrade")}
            </a>
          </Button>
        ) : undefined
      }
    />
  );
}

export function ResourcesPanel({
  resources,
  canApps,
  canDatabases,
  network = null,
}: {
  resources: TeamResourcesDTO;
  canApps: boolean;
  canDatabases: boolean;
  network?: TeamNetworkView | null;
}) {
  const t = useTranslations("teams.resources");
  if (!resources.quota)
    return (
      <div className="space-y-6">
        <ResourcesHeader />
        <EmptyState
          graphic={<NoTeamPlanArt />}
          title={t("empty.title")}
          description={t("empty.description")}
        />
        {network && <TeamNetworkCard network={network} canApps={canApps} />}
      </div>
    );
  return (
    <div className="space-y-6">
      <ResourcesHeader upgradeUrl={resources.quota.upgradeUrl} />
      <Usage resources={resources} />
      {network && <TeamNetworkCard network={network} canApps={canApps} />}
      <Workloads
        workloads={resources.workloads}
        canApps={canApps}
        canDatabases={canDatabases}
      />
    </div>
  );
}

interface Meter {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  used?: number;
  limit?: number | null;
}

function Usage({ resources: r }: { resources: TeamResourcesDTO }) {
  const t = useTranslations("teams.resources");
  const f = useFormats();
  const format = useFormatter();
  const q = r.quota!;
  const u = r.usage;

  // A measured resource: always listed, with its total when the plan sells one.
  function measured(
    used: number | undefined,
    limit: number | null,
    show: (n: number) => string,
  ) {
    if (used == null)
      return limit ? t("noDataOf", { total: show(limit) }) : t("noData");
    return limit
      ? t("usedOf", { used: show(used), total: show(limit) })
      : show(used);
  }
  const counted = (
    used: number,
    limit: number | null,
  ): Pick<Meter, "value" | "used" | "limit"> => ({
    value: limit
      ? t("usedOf", {
          used: format.number(used),
          total: format.number(limit),
        })
      : format.number(used),
    used,
    limit,
  });

  // The bar fills from the figure shown, so "0 of 1 core" never has a sliver.
  const cpu = u && cores(u.cpuMillis);
  const memory = q.memoryMb && q.memoryMb * MB;
  const disk = q.diskGb && q.diskGb * GB;
  const meters: Meter[] = [
    {
      icon: Cpu,
      label: t("cpu"),
      used: cpu == null ? undefined : cpu * 1000,
      limit: q.cpuMillis,
      value:
        cpu == null
          ? q.cpuMillis
            ? t("noDataOf", {
                total: t("cores", { count: cores(q.cpuMillis) }),
              })
            : t("noData")
          : q.cpuMillis
            ? t("cpuOf", {
                used: format.number(cpu),
                total: cores(q.cpuMillis),
              })
            : t("cores", { count: cpu }),
    },
    {
      icon: MemoryStick,
      label: t("memory"),
      used: u?.memoryBytes,
      limit: memory,
      value: measured(u?.memoryBytes, memory, f.bytes),
    },
    {
      icon: HardDrive,
      label: t("disk"),
      used: u?.diskBytes,
      limit: disk,
      value: measured(u?.diskBytes, disk, f.bytes),
    },
    {
      icon: ArrowDownUp,
      label: t("traffic"),
      value: u
        ? t("trafficValue", {
            out: f.bytes(u.trafficOutBytes),
            in: f.bytes(u.trafficInBytes),
          })
        : t("noData"),
    },
  ];
  if (q.maxApps != null)
    meters.push({
      icon: AppWindow,
      label: t("apps"),
      ...counted(r.appCount, q.maxApps),
    });
  if (q.maxDatabases != null)
    meters.push({
      icon: Database,
      label: t("databases"),
      ...counted(r.databaseCount, q.maxDatabases),
    });
  if (q.backupGb != null)
    meters.push({
      icon: Archive,
      label: t("backups"),
      value: f.bytes(q.backupGb * GB),
    });
  if (q.pids != null)
    meters.push({
      icon: Layers,
      label: t("processes"),
      value: format.number(q.pids),
    });
  if (q.bandwidthMbit != null)
    meters.push({
      icon: Gauge,
      label: t("bandwidth"),
      value: t("speedLimit", { speed: format.number(q.bandwidthMbit) }),
    });
  return (
    <Card>
      <CardContent className="space-y-5 pt-6">
        <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {meters.map((m) =>
            m.limit != null && m.used != null ? (
              <UsageMeter
                key={m.label}
                icon={m.icon}
                label={m.label}
                value={m.value}
                percent={pct(m.used, m.limit)}
                barClassName={m.used > m.limit ? "bg-destructive" : undefined}
              />
            ) : (
              <Line
                key={m.label}
                icon={m.icon}
                label={m.label}
                value={m.value}
              />
            ),
          )}
        </div>
        {u && (
          <p className="text-xs text-muted-foreground">
            {t("checked")} <TimeAgo at={u.sampledAt} />
          </p>
        )}
      </CardContent>
    </Card>
  );
}

// A figure with no bar to fill.
function Line({ icon: Icon, label, value }: Meter) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Icon className="size-3.5" />
          {label}
        </span>
        <span className="tabular-nums">{value}</span>
      </div>
    </div>
  );
}

function Workloads({
  workloads,
  canApps,
  canDatabases,
}: {
  workloads: WorkloadResourcesDTO[];
  canApps: boolean;
  canDatabases: boolean;
}) {
  const t = useTranslations("teams.resources");
  if (!workloads.length) return null;
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.name")}</TableHead>
            <TableHead>{t("columns.memory")}</TableHead>
            <TableHead>
              <span className="flex items-center gap-1">
                {t("columns.priority")}
                <InfoTip content={t("priorityTip")} />
              </span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {workloads.map((w) => (
            <WorkloadRow
              key={w.id}
              workload={w}
              editable={w.kind === "app" ? canApps : canDatabases}
            />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function WorkloadRow({
  workload: w,
  editable,
}: {
  workload: WorkloadResourcesDTO;
  editable: boolean;
}) {
  const t = useTranslations("teams.resources");
  const f = useFormats();
  const [priority, setPriority] = React.useState<Priority>(w.priority);
  const [saving, setSaving] = React.useState(false);
  const Icon = w.kind === "app" ? AppWindow : Database;
  const settings =
    w.kind === "app"
      ? `/apps/${w.slug}/settings/resources`
      : `/storage/databases/${w.id}/settings/resources`;

  async function change(next: Priority) {
    const was = priority;
    setPriority(next);
    setSaving(true);
    const mutation =
      w.kind === "app" ? "setAppPriority" : "setDatabasePriority";
    const res = await gqlAction(
      `mutation ($id: ID!, $p: ResourcePriority!) { ${mutation}(id: $id, priority: $p) }`,
      { id: w.id, p: next },
    );
    setSaving(false);
    if (res.ok) return void toast.success(t("prioritySaved", { name: w.name }));
    setPriority(was);
    toast.error(res.error);
  }

  return (
    <TableRow>
      <TableCell>
        <span className="flex min-w-0 items-center gap-2">
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0">
            <Link href={settings} className="block truncate font-medium">
              {w.name}
            </Link>
            {(w.memoryMaxMb != null || w.memoryLowMb != null) && (
              <span className="block truncate text-xs text-muted-foreground">
                {[
                  w.memoryMaxMb != null &&
                    t("cap", { size: f.bytes(w.memoryMaxMb * MB) }),
                  w.memoryLowMb != null &&
                    t("reserve", { size: f.bytes(w.memoryLowMb * MB) }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
          </span>
        </span>
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {w.memoryBytes == null ? "-" : f.bytes(w.memoryBytes)}
      </TableCell>
      <TableCell>
        <Select
          value={priority}
          onValueChange={(v) => change(v as Priority)}
          disabled={!editable || saving}
        >
          <SelectTrigger
            className="w-32"
            aria-label={t("priorityOf", { name: w.name })}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["low", "normal", "high"] as const).map((p) => (
              <SelectItem key={p} value={p}>
                {t(`priority.${p}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableCell>
    </TableRow>
  );
}

export function ResourcesPanelSkeleton() {
  return (
    <div className="space-y-6" aria-busy>
      <ResourcesHeader />
      <Card>
        <CardContent className="grid gap-x-8 gap-y-4 pt-6 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="h-3.5 w-2/3" />
              <Skeleton className="h-1.5 w-full" />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
