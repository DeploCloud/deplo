"use client";

import { useTranslations } from "next-intl";

import { METRICS } from "@/components/monitoring/metric-panel";
import { pct } from "@/components/monitoring/container-readings";
import { cn } from "@/lib/utils";
import { useFormats } from "@/lib/i18n/format";

export interface ServiceInstance {
  name: string;
  service?: string | null;
  replica?: string | null;
  server?: string | null;
  running: boolean;
  cpu: number;
  memUsed: number;
  state: string;
  health: string;
  restartCount: number;
}

// How a service is doing, in words only when it is not simply up.
function stateOf(
  t: ReturnType<typeof useTranslations<"monitoring.services">>,
  c: ServiceInstance,
): {
  dot: string;
  note: string | null;
  warn?: boolean;
} {
  if (c.health === "unhealthy")
    return { dot: "bg-destructive", note: t("states.unhealthy"), warn: true };
  if (c.health === "starting")
    return { dot: "bg-[var(--warning)]", note: t("states.starting") };
  switch (c.state) {
    case "running":
      return { dot: "bg-[var(--success)]", note: null };
    case "restarting":
      return {
        dot: "bg-[var(--warning)]",
        note: t("states.restarting"),
        warn: true,
      };
    case "dead":
      return { dot: "bg-destructive", note: t("states.crashed"), warn: true };
    case "":
      return c.running
        ? { dot: "bg-[var(--success)]", note: null }
        : { dot: "bg-muted-foreground", note: t("states.stopped") };
    case "exited":
      return { dot: "bg-muted-foreground", note: t("states.stopped") };
    default:
      return { dot: "bg-muted-foreground", note: c.state };
  }
}

// The services behind the chart, busiest first. `coresEach` is what one container may use.
export function ServiceList({
  instances,
  metric,
  coresEach,
}: {
  instances: ServiceInstance[];
  metric: "cpu" | "memory";
  coresEach: number;
}) {
  const t = useTranslations("monitoring.services");
  const f = useFormats();
  const value = (c: ServiceInstance) =>
    !c.running
      ? 0
      : metric === "memory"
        ? c.memUsed
        : coresEach > 0
          ? c.cpu / coresEach
          : c.cpu;
  const rows = [...instances].sort((a, b) => value(b) - value(a));
  const max = Math.max(0, ...rows.map(value)) || 1;

  return (
    <section className="space-y-3">
      <h2 className="text-sm font-medium">{t("title", { metric })}</h2>
      <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
        {rows.map((c) => {
          const st = stateOf(t, c);
          const note = [
            st.note,
            c.restartCount > 0
              ? t("restarted", { count: c.restartCount })
              : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <li
              key={`${c.name}@${c.server ?? ""}`}
              className="grid h-12 grid-cols-[minmax(0,1fr)_5rem] items-center gap-5 px-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,13rem)_5rem]"
            >
              <span className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden
                  className={cn("size-2 shrink-0 rounded-full", st.dot)}
                />
                <span className="truncate text-sm font-medium" title={c.name}>
                  {c.replica ?? c.service ?? c.name}
                </span>
                {note && (
                  <span
                    className={cn(
                      "shrink-0 text-xs",
                      st.warn || c.restartCount > 0
                        ? "text-warning"
                        : "text-muted-foreground",
                    )}
                  >
                    {note}
                  </span>
                )}
              </span>
              <span className="hidden h-1.5 rounded-full bg-secondary sm:block">
                <span
                  className="block h-full rounded-full"
                  style={{
                    width: `${(value(c) / max) * 100}%`,
                    background: METRICS[metric].color,
                  }}
                />
              </span>
              <span className="text-right text-sm tabular-nums">
                {c.running
                  ? metric === "cpu"
                    ? pct(f, value(c))
                    : f.size(value(c))
                  : ""}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
