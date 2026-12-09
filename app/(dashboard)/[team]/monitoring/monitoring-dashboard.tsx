"use client";

import * as React from "react";
import { ChevronLeft, ChevronsUpDown, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { TimeSeriesChart } from "@/components/monitoring/time-series-chart";
import { EmptyState } from "@/components/shared/empty-state";
import { FleetList, type FleetRow } from "@/components/monitoring/fleet-list";
import { CleanupNowButton } from "@/components/monitoring/cleanup-now-button";
import { ManageServerButton } from "@/components/monitoring/host-chip";
import { ServerPicker } from "@/components/monitoring/server-picker";
import {
  FleetStatus,
  FleetStatusSkeleton,
} from "@/components/monitoring/fleet-status";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  METRIC_SERIES,
  MetricDetail,
  MetricTabs,
  serverHeadline,
  serverReadings,
  serverStats,
  type Metric,
} from "@/components/monitoring/metric-panel";
import { TopApps } from "@/components/monitoring/top-apps";
import { DiskBreakdown } from "@/components/monitoring/disk-breakdown";
import {
  LiveStatusLine,
  mergeSamples,
  newestRows,
  pollIntervalFor,
  STALE_AFTER_MS,
  WindowSelector,
  WINDOWS,
} from "@/components/monitoring/dashboard-parts";
import { useKeep, useKept } from "@/components/monitoring/tab-memory";
import { gqlAction } from "@/lib/graphql-client";
import type { ServerMetrics } from "@/lib/data/monitoring";
import type { ServerStatus } from "@/lib/types/server";
import type { AgentReach } from "@/lib/version";
import { serverLabel } from "@/lib/utils";
import {
  MonitoringNoServersArt,
  NoLiveMetricsArt,
} from "@/components/art/team";
import { useFormats } from "@/lib/i18n/format";

interface ServerLite {
  id: string;
  name: string;
  status: ServerStatus;
  ip: string;
  dockerVersion: string;
  isDeploHost: boolean;
  agentReach: AgentReach;
}

const SERVER_FIELDS = `serverId online ts cpu cpuCores memUsed memTotal memPct
  memFree memCache diskUsed diskTotal diskPct netRx netTx load uptimeSec
  containers agentVersion expectedAgentVersion source`;
const FLEET_FIELDS = `serverId online ts cpu memPct diskPct containers
  agentVersion expectedAgentVersion source spark { ts cpu mem }`;

/** What the loading state needs to paint the dashboard again. */
export type DashboardSnapshot = {
  servers: ServerLite[];
  canManageServers: boolean;
};

export function MonitoringDashboard({
  servers,
  initialHistory,
  initialFleet,
  canManageServers,
}: DashboardSnapshot & {
  initialHistory: ServerMetrics[];
  initialFleet: FleetRow[];
}) {
  const t = useTranslations("monitoring");
  const tr = useTranslations("monitoring.readings");
  const ts = useTranslations("servers.toolbar");
  const f = useFormats();
  useKeep(
    "dashboard",
    React.useMemo(
      () => ({ servers, canManageServers }),
      [servers, canManageServers],
    ),
  );
  const [selectedId, setSelectedId] = useKept<string>("server", (kept) =>
    kept && servers.some((s) => s.id === kept) ? kept : (servers[0]?.id ?? ""),
  );
  const [windowMs, setWindowMs] = useKept<number>(
    "window",
    (kept) => kept ?? WINDOWS[0].ms,
  );
  const [history, setHistory] = useKept<Record<string, ServerMetrics[]>>(
    "history",
    (kept) => {
      const first = servers[0]?.id;
      if (!first || !initialHistory.length) return kept ?? {};
      return {
        ...kept,
        [first]: mergeSamples(kept?.[first] ?? [], initialHistory),
      };
    },
  );
  const [fleet, setFleet] = useKept<Record<string, FleetRow>>("fleet", (kept) =>
    newestRows([...Object.values(kept ?? {}), ...initialFleet]),
  );
  const [now, setNow] = React.useState<number>(() => Date.now());
  // Kept samples are old by nature: nothing is called stale before this visit's first answer.
  const [answeredFor, setAnsweredFor] = React.useState<string | null>(null);
  const [metric, setMetric] = useKept<Metric>(
    "metric",
    (kept) => kept ?? "cpu",
  );
  const [view, setView] = useKept<"server" | "all">(
    "view",
    (kept) => kept ?? "server",
  );
  const [query, setQuery] = React.useState("");

  const selected = servers.find((s) => s.id === selectedId) ?? servers[0];
  const showFleet = servers.length > 1;
  const pollMs = React.useMemo(
    () => pollIntervalFor((history[selectedId] ?? []).map((x) => x.ts)),
    [history, selectedId],
  );
  const online = Boolean(selected) && selected.status !== "provisioning";

  React.useEffect(() => {
    if (!selectedId || !online) return;
    let active = true;
    let busy = false;
    const seed = async () => {
      setNow(Date.now());
      if (busy) return;
      busy = true;
      try {
        const res = await gqlAction<
          { serverMetricsHistory: ServerMetrics[]; fleetMetrics: FleetRow[] },
          { history: ServerMetrics[]; fleet: FleetRow[] }
        >(
          `query MonitoringTick($serverId: ID!) {
            serverMetricsHistory(serverId: $serverId) { ${SERVER_FIELDS} }
            fleetMetrics { ${FLEET_FIELDS} }
          }`,
          { serverId: selectedId },
          (d) => ({ history: d.serverMetricsHistory, fleet: d.fleetMetrics }),
        );
        if (active) setAnsweredFor(selectedId);
        if (!active || !res.ok || !res.data) return;
        if (res.data.fleet.length) setFleet(newestRows(res.data.fleet));
        const seeded = res.data.history;
        if (seeded.length === 0) return;
        setHistory((h) => {
          const prev = h[selectedId] ?? [];
          const merged = mergeSamples(prev, seeded);
          if (
            merged.length === prev.length &&
            merged[merged.length - 1]?.ts === prev[prev.length - 1]?.ts
          ) {
            return h;
          }
          return { ...h, [selectedId]: merged };
        });
      } finally {
        busy = false;
      }
    };
    void seed();
    const iv = setInterval(seed, pollMs);
    const onWake = () => {
      if (document.visibilityState !== "hidden") void seed();
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    window.addEventListener("pageshow", onWake);
    return () => {
      active = false;
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("pageshow", onWake);
    };
  }, [selectedId, online, pollMs, setFleet, setHistory]);

  const samples = React.useMemo(
    () => history[selectedId] ?? [],
    [history, selectedId],
  );
  const cur = samples[samples.length - 1] ?? null;
  const stale =
    cur && answeredFor === selectedId ? now - cur.ts > STALE_AFTER_MS : false;

  const points = React.useMemo(
    () =>
      samples.map((s) => ({
        ts: s.ts,
        values: {
          cpu: s.cpu,
          mem: s.memPct,
          disk: s.diskPct,
          rx: s.netRx,
          tx: s.netTx,
        },
      })),
    [samples],
  );

  // The ring needs every team's apps, so it is an instance admin's view of the disk.
  const diskRing = metric === "disk" && canManageServers;
  const inWindow = React.useMemo(() => {
    const from = (cur?.ts ?? 0) - windowMs;
    return samples.filter((s) => s.ts >= from);
  }, [samples, cur, windowMs]);

  if (!selected) {
    return (
      <EmptyState
        graphic={<MonitoringNoServersArt />}
        title={t("dashboard.noServersTitle")}
        description={t("dashboard.noServers")}
      />
    );
  }

  const openServer = (id: string) => {
    setSelectedId(id);
    setView("server");
  };
  const q = query.trim().toLowerCase();
  const listed = q
    ? servers.filter((s) => serverLabel(s).toLowerCase().includes(q))
    : servers;

  return (
    <div className="space-y-8">
      <FleetStatus
        servers={servers}
        rows={fleet}
        onOpen={openServer}
        onSeeAll={view === "server" ? () => setView("all") : undefined}
      />

      {view === "all" ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="ghost" size="sm" onClick={() => setView("server")}>
              <ChevronLeft className="size-4" />
              {serverLabel(selected)}
            </Button>
            <div className="relative ml-auto w-full sm:w-72">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={ts("search")}
                aria-label={ts("search")}
                className="pl-9"
              />
            </div>
          </div>
          <FleetList
            servers={listed}
            rows={fleet}
            selectedId={selected.id}
            onSelect={openServer}
            canManageServers={canManageServers}
          />
        </section>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {showFleet ? (
                <ServerPicker
                  servers={servers}
                  rows={fleet}
                  selectedId={selected.id}
                  onSelect={setSelectedId}
                />
              ) : (
                <>
                  <span
                    className="max-w-full truncate text-sm font-medium"
                    title={serverLabel(selected)}
                  >
                    {serverLabel(selected)}
                  </span>
                  {canManageServers && (
                    <ManageServerButton id={selected.id} className="mr-0" />
                  )}
                </>
              )}
              {cur && <LiveStatusLine stale={stale} asOf={cur.ts} />}
              {cur && cur.uptimeSec > 0 && (
                <span className="text-xs text-muted-foreground">
                  {upFor(t, cur.uptimeSec)}
                </span>
              )}
            </div>
            {online && cur && (
              <WindowSelector windowMs={windowMs} onChange={setWindowMs} />
            )}
          </div>

          {!online || !cur ? (
            <EmptyState
              graphic={<NoLiveMetricsArt />}
              title={t("dashboard.noLiveTitle")}
              docs="monitoring.overview"
              description={
                selected.status === "provisioning"
                  ? t("dashboard.provisioning")
                  : t("dashboard.nothingYet")
              }
            />
          ) : (
            <>
              <MetricTabs
                active={metric}
                onSelect={setMetric}
                readings={serverReadings(f, inWindow)}
              />
              <MetricDetail
                metric={metric}
                headline={serverHeadline(tr, f, metric, cur)}
                stats={serverStats(tr, f, metric, inWindow)}
                showStats={!diskRing}
                chart={
                  diskRing ? (
                    <DiskBreakdown
                      serverId={selected.id}
                      serverName={serverLabel(selected)}
                      used={cur.diskUsed}
                      total={cur.diskTotal}
                      pct={cur.diskPct}
                    />
                  ) : (
                    <TimeSeriesChart
                      key={metric}
                      height={240}
                      unit={metric === "network" ? "bytesPerSec" : "percent"}
                      windowMs={windowMs}
                      points={points}
                      series={METRIC_SERIES[metric].map((s) => ({
                        ...s,
                        label: t(`metrics.${s.label}`),
                      }))}
                      ariaLabel={t("metrics.overTime", {
                        label: t(`metrics.${metric}`),
                      })}
                    />
                  )
                }
                action={
                  metric === "disk" &&
                  canManageServers &&
                  !diskRing && (
                    <CleanupNowButton
                      serverId={selected.id}
                      serverName={serverLabel(selected)}
                    />
                  )
                }
              />
              {canManageServers &&
                (metric === "cpu" || metric === "memory") && (
                  <div className="pt-3">
                    <TopApps serverId={selected.id} metric={metric} />
                  </div>
                )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function upFor(
  t: ReturnType<typeof useTranslations<"monitoring">>,
  sec: number,
): string {
  const days = Math.floor(sec / 86400);
  const hours = Math.floor(sec / 3600);
  if (days) return t("dashboard.upDays", { count: days });
  if (hours) return t("dashboard.upHours", { count: hours });
  return t("dashboard.upMinutes", { count: Math.max(1, Math.floor(sec / 60)) });
}

/** A reporting server's dashboard, before its numbers arrive. */
export function MonitoringDashboardSkeleton() {
  return (
    <div className="space-y-8" aria-busy inert>
      <FleetStatusSkeleton />
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Bone box>
            <Button variant="outline" size="sm" className="max-w-full gap-2">
              <span className="truncate font-medium">server-name</span>
              <ChevronsUpDown className="size-3.5" />
            </Button>
          </Bone>
          <WindowSelector windowMs={WINDOWS[0].ms} onChange={() => {}} />
        </div>
        <MetricTabs active="cpu" onSelect={() => {}} readings={null} />
        <Skeleton className="h-[240px] w-full rounded-lg" />
      </div>
    </div>
  );
}
