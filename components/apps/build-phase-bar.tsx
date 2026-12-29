"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { CircleCheck, CircleX } from "lucide-react";
import { motion } from "motion/react";

import { ScrollFade } from "@/components/ui/scroll-fade";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { Ping } from "@/components/motion/loops";
import { useHydrated } from "@/components/shared/use-hydrated";
import { buildPhases } from "@/lib/apps/build-phases";
import { isDeploymentLive } from "@/lib/apps/deployment-status";
import { cn, formatBuildDuration, formatClockTime } from "@/lib/utils";
import type { DeploymentStatus, LogLine } from "@/lib/types/deployment";

const TICK_MS = 500;
const PHASE_MIN = "4.625rem";

export function BuildPhaseBar({
  logs,
  status,
  startedAt,
  buildDurationMs,
}: {
  logs: LogLine[];
  status: DeploymentStatus;
  startedAt: string | null;
  buildDurationMs: number | null;
}) {
  const t = useTranslations("deployments.phases");
  const hydrated = useHydrated();
  const running =
    buildDurationMs == null && startedAt != null && isDeploymentLive(status);

  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [running]);

  const phases = React.useMemo(
    () => buildPhases({ logs, startedAt, buildDurationMs, nowMs: now }),
    [logs, startedAt, buildDurationMs, now],
  );

  const [painted, setPainted] = React.useState(0);
  if (painted === 0 && phases.length > 0) setPainted(phases.length);

  if (phases.length === 0) return null;

  return (
    <ScrollFade className="flex gap-1.5" aria-label={t("label")}>
      {phases.map((phase, i) => {
        const last = i === phases.length - 1;
        const opening = painted > 0 && i >= painted;
        const time = formatBuildDuration(phase.ms);
        const clock = formatClockTime(new Date(phase.startMs).toISOString(), {
          local: hydrated,
          millis: true,
        });
        const label = t(phase.key);
        const grow = Math.max(phase.ms, 1);
        return (
          <motion.div
            key={i}
            className="flex flex-col gap-1 overflow-hidden"
            style={{ flexBasis: 0 }}
            // The bar's first paint is not an entrance; a phase that opens after it grows in.
            initial={
              opening ? { minWidth: "0rem", opacity: 0, flexGrow: grow } : false
            }
            animate={{ minWidth: PHASE_MIN, opacity: 1, flexGrow: grow }}
            transition={{
              duration: 0.3,
              ease: "easeOut",
              minWidth: { duration: 0.2, ease: "easeOut" },
              opacity: { duration: 0.2, ease: "easeOut" },
            }}
          >
            <span
              className={cn(
                "truncate text-[11px] font-medium",
                last && running ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {label}
            </span>
            <SimpleTooltip content={t("tip", { label, time, clock })}>
              <div className="flex h-6 items-center justify-end gap-1.5 rounded-md border border-border bg-secondary px-1.5">
                <span className="truncate text-[11px] tabular-nums">
                  {time}
                </span>
                <PhaseOutcome last={last} status={status} running={running} />
              </div>
            </SimpleTooltip>
            <span className="truncate font-mono text-[10px] text-muted-foreground">
              {clock}
            </span>
          </motion.div>
        );
      })}
    </ScrollFade>
  );
}

function PhaseOutcome({
  last,
  status,
  running,
}: {
  last: boolean;
  status: DeploymentStatus;
  running: boolean;
}) {
  const t = useTranslations("shared.status");
  const tc = useTranslations("common");
  if (last && running) {
    return (
      <span
        className="relative flex size-2.5 shrink-0"
        aria-label={t("running")}
      >
        <Ping className="bg-[var(--warning)]" />
        <span className="relative inline-flex size-2.5 rounded-full bg-[var(--warning)]" />
      </span>
    );
  }
  if (last && status === "error") {
    return (
      <CircleX
        className="size-3.5 shrink-0 text-destructive"
        aria-label={t("failed")}
      />
    );
  }
  if (last && status === "canceled") {
    return (
      <span
        className="size-2.5 shrink-0 rounded-full bg-muted-foreground"
        aria-label={t("canceled")}
      />
    );
  }
  return (
    <CircleCheck
      className="size-3.5 shrink-0 text-[var(--success)]"
      aria-label={tc("done")}
    />
  );
}
