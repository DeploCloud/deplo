"use client";

import * as React from "react";
import { ManageServerButton } from "@/components/monitoring/host-chip";
import { Badge } from "@/components/ui/badge";
import { Info } from "lucide-react";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { useTranslations } from "next-intl";
import { StatusDot } from "@/components/shared/status-badge";
import { Sparkline } from "@/components/monitoring/sparkline";
import type { ServerStatus } from "@/lib/types/server";
import { cn } from "@/lib/utils";
import {
  AGENT_TOO_OLD_MESSAGE,
  agentUpdateAvailable,
  agentUsable,
  type AgentReach,
} from "@/lib/version";
import { stuckAgentMessage } from "@/lib/agent-reachability";

export interface FleetRow {
  serverId: string;
  online: boolean;
  ts: number;
  cpu: number;
  memPct: number;
  diskPct: number;
  containers: number;
  agentVersion: string | null;
  expectedAgentVersion: string;
  source: string;
  spark: { ts: number; cpu: number; mem: number }[];
}

const WARN_PCT = 80;

function severity(row: FleetRow | undefined): number {
  if (!row || row.ts <= 0) return -1;
  return Math.max(row.cpu, row.memPct, row.diskPct);
}

function worstFirst(rows: Record<string, FleetRow>) {
  return (a: { id: string; name: string }, b: { id: string; name: string }) => {
    const bucket = (v: number) => (v < 0 ? -1 : Math.floor(v / 10));
    return (
      bucket(severity(rows[b.id])) - bucket(severity(rows[a.id])) ||
      a.name.localeCompare(b.name)
    );
  };
}

function Pct({ value, className }: { value: number; className?: string }) {
  return (
    <p
      className={cn(
        "w-14 text-right text-sm font-medium tabular-nums",
        value > WARN_PCT && "text-[var(--warning)]",
        className,
      )}
    >
      {value.toFixed(0)}%
    </p>
  );
}

export function FleetList({
  servers,
  rows,
  selectedId,
  onSelect,
  canManageServers,
}: {
  servers: {
    id: string;
    name: string;
    status: ServerStatus;
    agentReach: AgentReach;
  }[];
  rows: Record<string, FleetRow>;
  selectedId: string;
  onSelect: (id: string) => void;
  canManageServers: boolean;
}) {
  const t = useTranslations("monitoring");
  const tm = useTranslations("monitoring.metrics");
  const ta = useTranslations("servers.agent");
  const ordered = React.useMemo(
    () => [...servers].sort(worstFirst(rows)),
    [servers, rows],
  );

  return (
    <div className="border-y border-border">
      <div className="flex items-center gap-3 border-b px-4 py-2 text-xs text-muted-foreground">
        <span className="size-2.5 shrink-0" aria-hidden />
        <span className="flex-1">{t("fleet.server")}</span>
        <span className="hidden w-[72px] sm:block" aria-hidden />
        <span className="w-14 text-right">{tm("cpu")}</span>
        <span className="w-16 text-right">{tm("memory")}</span>
        <span className="hidden w-14 text-right sm:block">{tm("disk")}</span>
        {canManageServers && <span className="w-[5.25rem]" aria-hidden />}
      </div>
      <ul className="divide-y divide-border">
        {ordered.map((s) => {
          const row = rows[s.id];
          const measured = Boolean(row && row.ts > 0);
          const selected = s.id === selectedId;
          const outdated = Boolean(
            row?.expectedAgentVersion &&
            row.agentVersion &&
            agentUpdateAvailable(row.agentVersion, row.expectedAgentVersion),
          );
          return (
            <li
              key={s.id}
              className={cn(
                "relative flex items-center transition-colors",
                selected ? "bg-surface" : "hover:bg-surface",
              )}
            >
              <button
                type="button"
                onClick={() => onSelect(s.id)}
                aria-pressed={selected}
                className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left"
              >
                <span
                  aria-hidden
                  className={cn(
                    "absolute inset-y-0 left-0 w-0.5",
                    selected && "bg-primary",
                  )}
                />
                <StatusDot status={s.status} />
                <p className="min-w-0 flex-1 truncate text-sm font-medium">
                  {s.name}
                </p>

                {outdated && !agentUsable(row?.agentVersion) ? (
                  <SimpleTooltip
                    content={
                      stuckAgentMessage(s.agentReach) ?? AGENT_TOO_OLD_MESSAGE
                    }
                  >
                    <Badge
                      variant="destructive"
                      className="hidden sm:inline-flex"
                    >
                      {ta("tooOld")}
                    </Badge>
                  </SimpleTooltip>
                ) : (
                  outdated && (
                    <Badge variant="outline" className="hidden sm:inline-flex">
                      {t("fleet.agentOutdated")}
                    </Badge>
                  )
                )}
                {row?.source === "docker-stats" && (
                  <SimpleTooltip content={t("fleet.dockerStatsTip")}>
                    <span role="img" aria-label={t("fleet.dockerStatsLabel")}>
                      <Info className="size-3.5 text-muted-foreground" />
                    </span>
                  </SimpleTooltip>
                )}

                {measured ? (
                  <>
                    <Sparkline
                      values={row.spark.map((p) => p.cpu)}
                      ariaLabel={t("fleet.cpuTrend", { name: s.name })}
                      className="hidden sm:block"
                    />
                    <Pct value={row.cpu} />
                    <Pct value={row.memPct} className="w-16" />
                    <Pct value={row.diskPct} className="hidden sm:block" />
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {t("noData")}
                  </span>
                )}
              </button>
              {canManageServers && <ManageServerButton id={s.id} />}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
