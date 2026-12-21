"use client";

import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { AppLogo } from "@/components/shared/project-logo";
import { DB_LOGOS } from "@/components/storage/db-engines";
import { METRICS, rate } from "@/components/monitoring/metric-panel";
import { useKeptQuery } from "@/components/monitoring/tab-memory";
import type { ServerWorkload } from "@/lib/data/servers/workloads";
import type { DatabaseType } from "@/lib/types/database";
import { useFormats } from "@/lib/i18n/format";

type Row = Pick<
  ServerWorkload,
  | "id"
  | "name"
  | "logo"
  | "logoTone"
  | "engine"
  | "href"
  | "cpu"
  | "memUsed"
  | "netRx"
  | "netTx"
>;

const QUERY = /* GraphQL */ `
  query MonitoringTopApps($id: ID!) {
    serverWorkloads(id: $id) {
      id
      name
      logo
      logoTone
      engine
      href
      cpu
      memUsed
      netRx
      netTx
    }
  }
`;

const POLL_MS = 10_000;
const SHOWN = 6;

// The apps behind the chart: who is using this server's CPU, memory or network right now.
export function TopApps({
  serverId,
  metric,
}: {
  serverId: string;
  metric: "cpu" | "memory" | "network";
}) {
  const t = useTranslations("monitoring.topApps");
  const f = useFormats();
  const all =
    useKeptQuery<{ serverWorkloads: Row[] }>(QUERY, { id: serverId }, POLL_MS)
      ?.serverWorkloads ?? [];
  const value = (w: Row) =>
    (metric === "cpu"
      ? w.cpu
      : metric === "memory"
        ? w.memUsed
        : (w.netRx ?? 0) + (w.netTx ?? 0)) ?? 0;
  const top = all
    .filter((w) => value(w) > 0)
    .sort((a, b) => value(b) - value(a))
    .slice(0, SHOWN);
  if (top.length === 0) return null;
  const max = value(top[0]);

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">{t("title", { metric })}</h2>
        <Link
          href={`/settings/servers/${serverId}?tab=apps`}
          className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          {t("all", { count: all.length })}
          <ChevronRight className="size-3.5" />
        </Link>
      </div>
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
        {top.map((w) => {
          const engine = w.engine as DatabaseType | null;
          const body = (
            <>
              <span className="flex min-w-0 items-center gap-3">
                <AppLogo
                  logo={w.logo ?? (engine ? DB_LOGOS[engine] : null)}
                  tone={w.logoTone}
                  size={22}
                />
                <span className="truncate text-sm font-medium">{w.name}</span>
              </span>
              <span className="hidden h-1.5 rounded-full bg-secondary sm:block">
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${(value(w) / max) * 100}%`,
                    background: METRICS[metric].color,
                  }}
                />
              </span>
              <span className="text-right text-sm tabular-nums">
                {metric === "cpu"
                  ? `${f.fixed(value(w), 1)}%`
                  : metric === "memory"
                    ? f.size(value(w))
                    : rate(f, value(w))}
              </span>
              <ChevronRight className="size-4 text-muted-foreground" />
            </>
          );
          const row =
            "grid h-12 grid-cols-[minmax(0,1fr)_5rem_1rem] items-center gap-5 px-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,13rem)_5rem_1rem]";
          return (
            <li key={w.id}>
              {w.href ? (
                <Link
                  href={w.href}
                  className={`${row} transition-colors hover:bg-surface`}
                >
                  {body}
                </Link>
              ) : (
                <div className={row}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
